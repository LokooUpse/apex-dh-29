/**
 * BikePhysicsEngine.js
 * Production-grade, arcade-realistic Downhill Mountain Bike Physics Engine.
 * Pure ES module — zero DOM dependencies, zero external imports.
 * Coordinate system: Y-up, +Z forward, +X rider left.
 * With forward = (sin(yaw), cos(yaw)), leftVec = (rx, rz) = (cos(yaw), -sin(yaw)).
 *
 * v6 Rebalance & Skill-Depth Upgrades:
 * - _getCenterlinePose() queries track.getTrackCenterAtZ(z) first before fallbacks.
 * - _querySurface() falls back to track.halfWidth ?? 1.95 (not 3.2) for honest tape drag.
 * - Bridge false-kicker fix (skip kicker launch on featureKind === 'bridge' or track.bridgeZone).
 * - Flat bunny-hop boost exploit fix (landing boosts require _launchedFromFeature).
 * - Differentiated landing rewards: STOMPED! (+0.85 m/s) vs CLEAN WHIP! (+2.25 m/s, peakAirWhip > 0.28).
 * - Split dedicated Pump (input.pumpHold) vs Bunny-Hop (input.pump) to remove Spacebar conflict.
 * - Tactical Sprint Stamina (stamina01: -0.21/s drain while pedaling, +0.30/s recovery, 0.22x exhausted floor).
 * - Rock braking risk (-28% max decel + slight slip jitter) & over-cooked drift scrub penalty.
 * - Realistic wall-ride grip (1.18, bankGripBoost capped at 1.22) + gravity pull below 10.0 m/s.
 * - Tiered crash recovery: glancing/OTB (0.55s, +0.75s, roll at 6.5 m/s) vs frontal smash (0.75s, +1.25s, roll at 5.0 m/s).
 * - Flow telemetry: stamina01, flowScore, trickCount, hadCrash.
 */

const FIXED_DT = 1 / 120;
const MAX_FRAME_DT = 0.05;
const GRAVITY_SLOPE = 15.6; // stronger alpine downhill gravity for thrilling high-speed chutes
const GRAVITY_AIR = 13.8; // floaty, controllable Descenders-style ballistic jump arcs
const GRAVITY = GRAVITY_AIR; // alias for crash tumble fallback
const LAUNCH_SNAP_GRACE_SEC = 0.20; // disable ground-snapping right after takeoff
const KICKER_HOP_IMPULSE_VY = 2.2; // extra big-air pop when bunny-hopping at lip
const MAX_ROLL = 0.56; // ~32 degrees
const MAX_BRAKE_DECEL = 16.5; // m/s^2 crisp 4-piston hydraulic brakes
const WHEEL_RADIUS = 0.365; // ~29" DH wheel with 2.5" tire
const PRELOAD_TIME = 0.25; // seconds to build bunny-hop / pump preload 0 -> 1
const BIKE_RADIUS = 0.55; // collision radius in meters
const MAX_AIR_WHIP = 0.62; // ~35 degrees mid-air whip/scrub
const MAX_AIR_ROLL = 0.62; // ~35 degrees mid-air scrub/tabletop roll
const SCRUB_ARM_WINDOW_SEC = 0.22; // post-takeoff window to trigger Pro Scrub
const SCRUB_VY_MIN = 2.2; // m/s minimum upward velocity for Pro Scrub
const SCRUB_VY_CUT = 0.68; // ~32% upward launch velocity reduction on scrub
const SCRUB_SPEED_CARRY = 1.35; // m/s forward speed carry on Pro Scrub
const SCRUB_LAND_PENALTY_ROLL = 0.34; // rad excess roll on touchdown scrubs speed
const SCRUB_LEVEL_RETURN_RATE = 6.5; // rad/s spring return when drift released
const MAX_SPEED_MS = 27.8; // m/s (~100 km/h) realistic DH terminal safety cap
const SPLIT_CHECKPOINTS_M = [175, 350, 525];

const CRASH_IMPACT_SPEED = -4.2; // m/s frontal impact threshold to trigger ragdoll ejection
const CRASH_RAGDOLL_DURATION_SEC = 3.2; // seconds to hold ragdoll ejection before full-run restart is ready

const DRIFT_GRIP_MULT = 0.52; // ~48% reduction in lateral grip damping rate
const DRIFT_COMMIT_TIME_SEC = 0.22; // sustained hard brake+steer required without Shift to break rear traction
const DRIFT_TRIGGER_SPEED_MS = 9.5; // m/s minimum speed to break traction via brake+steer
const DRIFT_TRIGGER_STEER = 0.82; // sharp steering threshold for committed brake+steer drift
const DRIFT_TRIGGER_BRAKE = 0.72; // strong brake threshold for committed brake+steer drift
const DRIFT_OVERCOOK_LAT_VEL = 8.2; // m/s lateral speed threshold for over-cooked drift scrub
const DRIFT_OVERCOOK_DURATION_SEC = 1.8; // seconds continuous drift before extra scrub kicks in
const DRIFT_OVERCOOK_EXTRA_SCRUB = 4.2; // m/s^2 extra deceleration when over-cooking drift

const HALF_WHEELBASE = 0.64; // ~1.28m modern DH wheelbase
const WHEELBASE = HALF_WHEELBASE * 2;
const SUSP_TRAVEL_M = 0.20; // 200mm front & rear travel
const AIR_PITCH_GRACE_SEC = 0.14; // suppress W/S air pitch right off takeoff lip

const PUMP_MIN_SLOPE_SIN = 0.04; // requires genuine downhill gradient (zero flat-ground exploit)
const PUMP_COMPRESS_TIME = 0.28; // seconds to compress rider & suspension 0 -> 1
const PUMP_RELEASE_COOLDOWN_SEC = 0.95; // cooldown between pump-snap release boosts
const PUMP_CALLOUT_COOLDOWN_SEC = 1.6; // rate-limit PUMP! feedback callout
const STAMINA_PUMP_DRAIN_PER_SEC = 0.15; // realistic leg effort during active pumping
const OBSTACLE_BIKE_RADIUS = 0.44; // solid obstacle collision radius in meters
const OBSTACLE_SEARCH_RADIUS = 3.2; // query radius for track.getNearbyObstacles
const OBSTACLE_SCRAPE_COOLDOWN_SEC = 0.18; // throttle rail/obstacle scrape telemetry

const STAMINA_DRAIN_PER_SEC = 0.21; // ~4.8s full sprint
const STAMINA_RECOVER_PER_SEC = 0.34; // recovers briskly when coasting
const STAMINA_EXHAUSTED_PEDAL_MULT = 0.22; // pedal drive floor when exhausted

const MAX_PEDAL_SPEED_MS = 21.5; // ~77 km/h DH sprint cadence taper limit
const AIR_PITCH_RATE = 1.85; // rad/s mid-air pitch control rate (W=nose down, S=nose up)
const MAX_AIR_PITCH = 0.65; // rad clamp for mid-air pitch
const OTB_IMPACT_VEL = 8.2; // m/s landing impact velocity threshold for OTB crash
const OTB_PITCH_MISMATCH = 0.44; // rad pitch mismatch threshold for OTB crash
const BIG_AIR_DROP_M = 1.8; // meters peak air height for strict bad-pitch crash check
const BIG_AIR_PITCH_CRASH = 0.48; // rad |pitchError| threshold on big air > 1.8m drop

const DEFAULT_HALF_WIDTH = 1.95;
const TAPE_BOUNDARY_MARGIN_M = 0.85; // meters past halfWidth before brush/tape drag applies
const TAPE_EXTRA_DRAG = 3.2; // m/s^2 extra drag beyond course tape boundary
const DEFAULT_BRIDGE_ZONE = Object.freeze({ zMin: 230, zMax: 252 });
const DEFAULT_DROP_ZONE = Object.freeze({ zMin: 296, zMax: 305 });
const DEFAULT_PRO_LINE_ZONE = Object.freeze({ zMin: 465, zMax: 516 });

const BANK_GRIP_BOOST_MAX = 1.28;
const WALLRIDE_MIN_SPEED_MS = 10.0; // below this speed on wallride, gravity pulls rider down

const LANDING_BOOST_STOMPED = 0.85; // m/s modest boost for clean feature landing
const LANDING_BOOST_WHIP = 2.25; // m/s high-reward boost for deep clean whip
const WHIP_REWARD_THRESHOLD = 0.34; // rad peak air whip for ЧИСТЫЙ ВИП!
const WHIP_CLEAN_LANDING_MAX = 0.15; // rad straight touchdown threshold for whip bonus
const WHIP_PENALTY_START = 0.24; // rad (~14 deg) sideways landing scrubs speed, wobbles & decays Flow
const WHIP_CRASH_THRESHOLD = 0.36; // rad (~21 deg) extreme sideways landing triggers washout/crash

const FLOW_MULTIPLIER_MIN = 1.0;
const FLOW_MULTIPLIER_MAX = 5.0;
const FLOW_DECAY_DURATION_SEC = 4.5; // ~4.5s straight/flat riding to decay combo timer
const FLOW_DECAY_BRAKE_MULT = 2.4; // faster decay during heavy braking
const FLOW_DECAY_OFFTRACK_MULT = 3.5; // aggressive flow decay when riding off-track
const OFFTRACK_COMBO_BREAK_SEC = 1.1; // sustained off-track duration that breaks flow combo

const MANUAL_FLOW_TICK_SEC = 0.75; // steady flow reward interval while holding manual
const MANUAL_CHATTER_DRAG_MULT = 0.68; // moderated momentum preservation over trail chatter during manual
const MANUAL_BALANCE_GAIN_RATE = 0.42; // per sec base instability buildup (~2.38s balance window on smooth flat)
const MANUAL_BALANCE_RECOVER_RATE = 0.95; // per sec balance recovery when feathering/releasing KeyQ
const MANUAL_CHAIN_MIN_HOLD_SEC = 0.85; // require a genuine manual hold before incrementing chain count
const MANUAL_CHAIN_COOLDOWN_SEC = 0.6; // cooldown after releasing before next chain increment counts
const MANUAL_BALANCE_LIMIT = 1.0; // reaching 1.0 loops out / nose-drops cleanly
const MANUAL_STUMBLE_DURATION_SEC = 0.45; // brief stumble lockout after looping out
const MANUAL_LOOPOUT_SPEED_KEEP = 0.78; // scrub 22% speed on loop-out stumble

const FLOW_POINTS = Object.freeze({
  stomped: 120,
  cleanWhip: 200,
  scrub: 180,
  slopeMatch: 120,
  wallride: 100,
  drift: 50,
  pump: 60,
  bermFlow: 80,
  rockGarden: 75,
  manual: 90,
  proLine: 180,
  aLineBonus: 250,
  landingZone: 150,
});

const SURFACE_PROPS = Object.freeze({
  dirt: { grip: 1.0, drag: 0.022, chatter: 0.0 },
  wood: { grip: 1.12, drag: 0.012, chatter: 0.0 },
  rock: { grip: 0.84, drag: 0.032, chatter: 1.0 },
  wallride: { grip: 1.18, drag: 0.012, chatter: 0.05 },
  offtrack: { grip: 0.68, drag: 0.14, chatter: 0.65 },
});

function finite(v, fallback = 0) {
  return Number.isFinite(v) ? v : fallback;
}

function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function normalizeAngle(a) {
  if (!Number.isFinite(a)) return 0;
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function safeSurfaceProps(surface) {
  if (typeof surface === 'string' && SURFACE_PROPS[surface]) {
    return SURFACE_PROPS[surface];
  }
  return SURFACE_PROPS.dirt;
}

function normalizeNormal(nx, ny, nz) {
  const x = finite(nx, 0);
  const y = finite(ny, 1);
  const z = finite(nz, 0);
  const len = Math.hypot(x, y, z);
  if (len < 1e-6) return { nx: 0, ny: 1, nz: 0 };
  return { nx: x / len, ny: y / len, nz: z / len };
}

function defaultTrackSurface(x, z, fallbackHalfWidth = DEFAULT_HALF_WIDTH) {
  return {
    y: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    surface: 'dirt',
    featureKind: null,
    bankAngle: 0,
    onTrack: true,
    distFromCenter: 0,
    halfWidth: fallbackHalfWidth,
    trackYaw: 0,
    lineChoice: null,
    splitId: null,
    inLandingZone: false,
    caseZone01: 0,
    onALine: false,
    aLineRisk: 0,
    offCamberRad: 0,
    onWetRoot: false,
    wetRootSlip: 0,
    wetRootAngleRad: 0,
    rootBump: 0,
  };
}

export class BikePhysicsEngine {
  /**
   * @param {object} [options]
   * @param {object} [options.track] Track interface with getSurfaceAt(x, z), optional getTrackCenterAtZ(z), getColliders(), checkpoints, finishZ, startZ, halfWidth, bridgeZone, dropZone
   * @param {object} [options.startPose] Optional initial pose { x, y, z, yaw }
   */
  constructor({ track = null, startPose = null } = {}) {
    this.track = track || {};
    this._startPose = startPose ? { ...startPose } : null;
    this._accumulator = 0;

    // Pre-allocated zero-GC scratch buffers for the fixed-step simulation loop
    this._surfCenter = defaultTrackSurface(0, 0, DEFAULT_HALF_WIDTH);
    this._surfFront = defaultTrackSurface(0, 0, DEFAULT_HALF_WIDTH);
    this._surfRear = defaultTrackSurface(0, 0, DEFAULT_HALF_WIDTH);
    this._surfTemp = defaultTrackSurface(0, 0, DEFAULT_HALF_WIDTH);
    this._nearbyObstacles = [];
    this._speedProfile = new Float32Array(32);
    this._safeInput = { steer: 0, pedal: 0, brake: 0, brakeFront: 0, brakeRear: 0, pump: 0, pumpHold: 0, drift: 0, manual: 0, throttle: 0 };
    this._crashEvent = {
      id: 0,
      reason: '',
      impactSpeed: 0,
      preVx: 0,
      preVy: 0,
      preVz: 0,
      normalX: 0,
      normalZ: 1,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      pitch: 0,
      roll: 0,
    };
    // Pre-allocated zero-GC snapshot buffers reused by getState()
    this._lastSplitSnapshot = { sectorIndex: 0, timeSec: 0, z: 0 };
    this._lastSplitEventSnapshot = { seq: 0, index: 0, sectorIndex: 0, total: 0, timeSec: 0, sectorTimeSec: 0, z: 0 };
    this._currentSplitsSnapshot = [];
    this._stateSnapshot = {
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: 0,
      roll: 0,
      steerAngle: 0,
      speedMs: 0,
      speedKmh: 0,
      gradePct: 0,
      gear: 1,
      forkCompression: 0,
      rearCompression: 0,
      frontSuspComp: 0,
      rearSuspComp: 0,
      bottomOutIntensity: 0,
      impactG: 0,
      barTwitch: 0,
      counterSteerBar: 0,
      brakeDive: 0,
      rearSlipAngle: 0,
      tireLoadFront: 0.95,
      tireLoadRear: 1.05,
      counterPumpSuccess: false,
      whipSnapIntensity: 0,
      cornerLoad01: 0,
      brakeFront: 0,
      brakeRear: 0,
      brake: 0,
      pedaling: false,
      slope: 0,
      preload01: 0,
      airWhipAngle: 0,
      airWhipPeak: 0,
      airRoll: 0,
      scrubActive: false,
      scrubIntensity: 0,
      slopePitchTarget: 0,
      pitchError: 0,
      pitchMatch01: 1,
      lastSplit: null,
      currentSplits: this._currentSplitsSnapshot,
      lastSplitEvent: null,
      checkpointsPassed: 0,
      checkpointCount: 0,
      isGrounded: true,
      airtime: 0,
      airTime: 0,
      lastAirDuration: 0,
      surface: 'dirt',
      progress01: 0,
      finished: false,
      finishTimeSec: 0,
      elapsedSec: 0,
      topSpeedKmh: 0,
      totalAirtimeSec: 0,
      stamina01: 1,
      flowScore: 0,
      flowMultiplier: FLOW_MULTIPLIER_MIN,
      flowDecay: 0,
      mudAccumRate: 0,
      roostIntensity: 0,
      trickCount: 0,
      crashed: false,
      crashElapsed: 0,
      crashDuration: CRASH_RAGDOLL_DURATION_SEC,
      crashRestartReady: false,
      crashReason: '',
      crashEvent: this._crashEvent,
      hadCrash: false,
      eventCallout: '',
      eventCalloutColor: '',
      activeLineChoice: null,
      hitImpact: 0,
      offTrack: false,
      isDrifting: false,
      lateralSlip: 0,
      wheelSpinRad: 0,
      isManual: false,
      manualBalance: 0,
      manualStumble: false,
      lastObstacleHit: null,
      pumpActive: false,
      pumpCharge: 0,
      pumpZoneQuality: 0,
      pumpBoostEvent: null,
      frontWashout01: 0,
      rearLock01: 0,
      wobbleAmp: 0,
      wobblePhase: 0,
      wobbleActive: false,
      casingIntensity: 0,
      lastLandingType: 'none',
      casingEventSeq: 0,
      pumpPhase: 'idle',
      pumpTimingScore: 0,
      onWetRoot: false,
      wetRootSlip: 0,
      offCamberRad: 0,
      onOffCamber: false,
      onALine: false,
      aLineRisk: 0,
      splitChoiceSeq: 0,
      lastSplitChoice: '',
    };

    // Internal simulation state initialized in reset()
    this._initDefaults();
    this.reset(startPose || {});
  }

  _initDefaults() {
    this.x = 0;
    this.y = 0;
    this.z = 0;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;
    this.steerAngle = 0;

    this.speedMs = 0;
    this.speedKmh = 0;
    this.gradePct = 0;
    this.gear = 1;

    this.forkCompression = 0.14;
    this.rearCompression = 0.14;
    this.frontSuspComp = 0.14;
    this.rearSuspComp = 0.14;
    this._forkVel = 0;
    this._rearVel = 0;
    this._frontWheelLoad01 = 0.5;
    this._rearWheelLoad01 = 0.5;
    this.tireLoadFront = 0.95;
    this.tireLoadRear = 1.05;
    this.brakeDive = 0;
    this.rearSlipAngle = 0;
    this.barTwitch = 0;
    this._barTwitchVel = 0;
    this.counterSteerBar = 0;
    this.bottomOutIntensity = 0;
    this.impactG = 0;
    this._counterPumpTimer = 0;
    this.counterPumpSuccess = false;
    this.whipSnapIntensity = 0;
    this.cornerLoad01 = 0;
    this._manualBias = 0;
    this._prevFrontGroundY = 0;
    this._prevRearGroundY = 0;

    this.brakeFront = 0;
    this.brakeRear = 0;

    // v36 Hardcore physics state
    this.frontWashout01 = 0;
    this.rearLock01 = 0;
    this._frontOtbTimer = 0;
    this.wobbleAmp = 0;
    this.wobblePhase = 0;
    this.wobbleActive = false;
    this._wobbleCritTimer = 0;
    this._prevSteerInput = 0;
    this.casingIntensity = 0;
    this.lastLandingType = 'none';
    this.casingEventSeq = 0;
    this.pumpPhase = 'idle';
    this.pumpTimingScore = 0;
    this._pumpHoldDuration = 0;
    this._pumpReleasePhaseTimer = 0;
    this._pumpOverheld = false;
    this.onWetRoot = false;
    this.wetRootSlip = 0;
    this.offCamberRad = 0;
    this.onOffCamber = false;
    this.onALine = false;
    this.aLineRisk = 0;
    this.splitChoiceSeq = 0;
    this.lastSplitChoice = '';
    this._lastRecordedSplitId = null;
    this._lastRecordedLineChoice = null;

    this.isGrounded = true;
    this.airtime = 0;
    this.lastAirDuration = 0;
    this.surface = 'dirt';
    this.offTrack = false;

    this.progress01 = 0;
    this.finished = false;
    this.finishTimeSec = 0;
    this.elapsedSec = 0;
    this.topSpeedKmh = 0;
    this.totalAirtimeSec = 0;

    // Per-run zero-GC telemetry analytics (reset cleanly in reset(), preserved across reposition())
    this._analyticsMaxSpeedKmh = 0;
    this._analyticsSpeedSum = 0;
    this._analyticsSpeedSamples = 0;
    this._analyticsAirTimeTotalSec = 0;
    this._analyticsMaxAirTimeSec = 0;
    this._analyticsPumpAttempts = 0;
    this._analyticsPerfectPumps = 0;
    this._analyticsALineCount = 0;
    this._analyticsCleanLandings = 0;
    this._analyticsCasingCount = 0;
    this._analyticsCrashCount = 0;
    this._analyticsLastProfileIdx = -1;
    if (this._speedProfile) {
      this._speedProfile.fill(0);
    } else {
      this._speedProfile = new Float32Array(32);
    }

    this.stamina01 = 1.0;
    this.flowScore = 0;
    this.flowMultiplier = FLOW_MULTIPLIER_MIN;
    this.flowDecay = 0;
    this.mudAccumRate = 0;
    this.roostIntensity = 0;
    this.trickCount = 0;

    this.crashTimer = 0;
    this._crashDuration = CRASH_RAGDOLL_DURATION_SEC;
    this._crashEventId = 0;
    this._crashElapsed = 0;
    this._crashReason = '';
    this._crashRestartReady = false;
    if (this._crashEvent) {
      this._crashEvent.id = 0;
      this._crashEvent.reason = '';
      this._crashEvent.impactSpeed = 0;
      this._crashEvent.preVx = 0;
      this._crashEvent.preVy = 0;
      this._crashEvent.preVz = 0;
      this._crashEvent.normalX = 0;
      this._crashEvent.normalZ = 1;
      this._crashEvent.x = 0;
      this._crashEvent.y = 0;
      this._crashEvent.z = 0;
      this._crashEvent.yaw = 0;
      this._crashEvent.pitch = 0;
      this._crashEvent.roll = 0;
    }
    this.hadCrash = false;
    this.eventCallout = '';
    this.eventCalloutColor = '';
    this.hitImpact = 0;
    this.wheelSpinRad = 0;

    // Internal helpers
    this._preload = 0;
    this._pumpCompression = 0;
    this._isPedaling = false;
    this._airWhipAngle = 0;
    this._peakAirWhip = 0;
    this._maxAirWhipAbs = 0;
    this.airWhipPeak = 0;
    this._scrubArmTimer = 0;
    this.scrubActive = false;
    this.scrubIntensity = 0;
    this.airRoll = 0;
    this._scrubbedTakeoff = false;
    this.slopePitchTarget = 0;
    this.pitchError = 0;
    this.pitchMatch01 = 1;
    this._launchedFromFeature = false;
    this._driftTimer = 0;
    this._lastSplit = null;
    this._nextSplitIdx = 0;
    this.currentSplits = [];
    this.lastSplitEvent = null;
    this._splitSeq = 0;

    this._wasPumping = false;
    this._wasPumpHolding = false;
    this._pumpActive = false;
    this._pumpZoneQuality = 0.15;
    this._pumpBoostCooldown = 0;
    this._pumpReleaseCooldown = 0;
    this._pumpBoostSeq = 0;
    this._pumpBoostEvent = null;
    this._pumpFlatHintCount = 0;
    this._airPeakHeightAboveGround = 0;
    if (this._nearbyObstacles) this._nearbyObstacles.length = 0;
    this._lastObstacleHit = null;
    this._obstacleHitSeq = 0;
    this._obstacleScrapeCooldown = 0;
    this._recentLandingTimer = 0;
    this._isDrifting = false;
    this._lastVRight = 0;
    this._prevGroundY = 0;
    this._prevDualGroundY = 0;
    this._prevPitch = 0;
    this._prevGroundPitch = 0;
    this._rollVel = 0;
    this._steerImpulse = 0;
    this._calloutTimer = 0;
    this._lastWallrideCallout = -10;
    this._lastRockCallout = -10;
    this._lastDriftCallout = -10;
    this._lastBermCallout = -10;
    this._lastProLineCallout = -10;
    this._activeLineChoice = null;
    this._activeSplitId = null;
    this._aLineTimeSec = 0;
    this._awardedSplits = new Set();
    this._lastLandingTimer = 99;
    this._prevSurface = 'dirt';
    this._chatterPhase = 0;
    this._jumpCooldown = 0;
    this._launchSnapGraceSec = 0;
    this._wasOnKicker = false;
    this._wasOnDrop = false;
    this._kickerExitTimer = 0;
    this._peakLipPitch = 0;
    this._brakeHoldTimer = 0;
    this._hardBrakeSteerTimer = 0;
    this._offTrackTimer = 0;
    this._manualHoldTimer = 0;
    this._manualFlowTickTimer = 0;
    this._manualChainCount = 0;
    this._manualChainCooldownTimer = 0;
    this._wasManualPull = false;
    this._manualBalance = 0;
    this._manualStumbleTimer = 0;
    this._startZ = 8;
    this._finishZ = -1;
    this._finishDir = 1;
  }

  _getFallbackHalfWidth() {
    return Number.isFinite(this.track?.halfWidth) ? this.track.halfWidth : DEFAULT_HALF_WIDTH;
  }

  _getBridgeZone() {
    return this.track?.manifest?.bridgeZone || this.track?.bridgeZone || DEFAULT_BRIDGE_ZONE;
  }

  _getDropZone() {
    return this.track?.manifest?.dropZone || this.track?.dropZone || DEFAULT_DROP_ZONE;
  }

  _getProLineZone() {
    return this.track?.manifest?.proLineZone || this.track?.proLineZone || DEFAULT_PRO_LINE_ZONE;
  }

  _getCheckpoints() {
    const manifestCps = this.track?.manifest?.checkpoints;
    if (Array.isArray(manifestCps) && manifestCps.length > 0) return manifestCps;
    if (Array.isArray(this.track?.checkpoints) && this.track.checkpoints.length > 0) return this.track.checkpoints;
    return SPLIT_CHECKPOINTS_M;
  }

  _querySurfaceInto(x, z, out) {
    const fallbackHW = this._getFallbackHalfWidth();
    let raw = null;
    if (this.track && typeof this.track.sampleSurface === 'function') {
      try {
        raw = this.track.sampleSurface(x, z, out) || out;
      } catch {
        raw = null;
      }
    } else if (this.track && typeof this.track.getSurfaceAt === 'function') {
      try {
        raw = this.track.getSurfaceAt(x, z);
      } catch {
        raw = null;
      }
    }
    if (!raw || typeof raw !== 'object') {
      out.y = 0;
      out.nx = 0;
      out.ny = 1;
      out.nz = 0;
      out.surface = 'dirt';
      out.featureKind = null;
      out.bankAngle = 0;
      out.onTrack = true;
      out.distFromCenter = 0;
      out.halfWidth = fallbackHW;
      out.trackYaw = 0;
      out.lineChoice = null;
      out.splitId = null;
      out.inLandingZone = false;
      out.caseZone01 = 0;
      out.onALine = false;
      out.aLineRisk = 0;
      out.offCamberRad = 0;
      out.onWetRoot = false;
      out.wetRootSlip = 0;
      out.wetRootAngleRad = 0;
      out.rootBump = 0;
      return out;
    }
    const rnx = finite(raw.nx, 0);
    const rny = finite(raw.ny, 1);
    const rnz = finite(raw.nz, 0);
    const nLen = Math.hypot(rnx, rny, rnz);
    if (nLen < 1e-6) {
      out.nx = 0;
      out.ny = 1;
      out.nz = 0;
    } else {
      out.nx = rnx / nLen;
      out.ny = rny / nLen;
      out.nz = rnz / nLen;
    }
    const surface = typeof raw.surface === 'string' && raw.surface.length > 0 ? raw.surface : 'dirt';
    out.y = finite(raw.y, 0);
    out.surface = surface;
    out.featureKind = typeof raw.featureKind === 'string' && raw.featureKind.length > 0 ? raw.featureKind : null;
    out.bankAngle = finite(raw.bankAngle, 0);
    out.onTrack = raw.onTrack !== undefined ? Boolean(raw.onTrack) : surface !== 'offtrack';
    out.distFromCenter = finite(raw.distFromCenter, 0);
    out.halfWidth = Number.isFinite(raw.halfWidth) ? raw.halfWidth : fallbackHW;
    out.trackYaw = finite(raw.trackYaw, 0);
    out.lineChoice = (raw.lineChoice === 'a_line' || raw.lineChoice === 'b_line') ? raw.lineChoice : null;
    out.splitId = (typeof raw.splitId === 'string' && raw.splitId.length > 0) ? raw.splitId : null;
    out.inLandingZone = Boolean(raw.inLandingZone);
    out.caseZone01 = clamp(finite(raw.caseZone01, 0), 0, 1);
    out.onALine = raw.onALine !== undefined ? Boolean(raw.onALine) : (out.lineChoice === 'a_line');
    out.aLineRisk = clamp(finite(raw.aLineRisk, out.onALine ? 0.65 : 0), 0, 1);
    out.offCamberRad = clamp(finite(raw.offCamberRad, 0), -0.65, 0.65);
    out.onWetRoot = Boolean(raw.onWetRoot);
    out.wetRootSlip = clamp(finite(raw.wetRootSlip, out.onWetRoot ? 0.7 : 0), 0, 1);
    out.wetRootAngleRad = finite(raw.wetRootAngleRad, 0);
    out.rootBump = clamp(finite(raw.rootBump, 0), 0, 1);
    return out;
  }

  _querySurface(x, z) {
    const out = defaultTrackSurface(x, z, this._getFallbackHalfWidth());
    return this._querySurfaceInto(x, z, out);
  }

  _getCenterlinePose() {
    const z = this.z;

    // Primary contract: track.getTrackCenterAtZ(z) MUST be checked first
    if (this.track && typeof this.track.getTrackCenterAtZ === 'function') {
      try {
        const c = this.track.getTrackCenterAtZ(z);
        if (typeof c === 'number' && Number.isFinite(c)) {
          const s = this._querySurface(c, z);
          return {
            x: c,
            y: s.y,
            z,
            yaw: finite(s.trackYaw, this.yaw),
          };
        }
        if (c && typeof c === 'object' && (Number.isFinite(c.cx) || Number.isFinite(c.x))) {
          const cx = Number.isFinite(c.cx) ? c.cx : (Number.isFinite(c.x) ? c.x : this.x);
          const cz = Number.isFinite(c.z) ? c.z : z;
          const s = this._querySurface(cx, cz);
          const cy = Number.isFinite(c.cy) ? c.cy : (Number.isFinite(c.y) ? c.y : this.y);
          return {
            x: cx,
            y: cy,
            z: cz,
            yaw: Number.isFinite(c.yaw) ? c.yaw : finite(s.trackYaw, this.yaw),
          };
        }
      } catch {
        // Fall through to alternate queries
      }
    }

    if (this.track && typeof this.track.getCenterAt === 'function') {
      try {
        const c = this.track.getCenterAt(z);
        if (c && Number.isFinite(c.x) && Number.isFinite(c.z)) {
          const s = this._querySurface(c.x, c.z);
          return {
            x: c.x,
            y: Number.isFinite(c.y) ? c.y : s.y,
            z: c.z,
            yaw: Number.isFinite(c.yaw) ? c.yaw : finite(s.trackYaw, this.yaw),
          };
        }
      } catch {
        // Fall through to alternate queries
      }
    }

    let cx = this.x;
    if (this.track && typeof this.track.getCenterX === 'function') {
      try {
        const maybeX = this.track.getCenterX(z);
        if (Number.isFinite(maybeX)) cx = maybeX;
      } catch {
        // Ignore
      }
    }
    const s = this._querySurface(cx, z);
    return {
      x: cx,
      y: s.y,
      z,
      yaw: finite(s.trackYaw, this.yaw),
    };
  }

  _getColliders() {
    if (this.track && typeof this.track.getColliders === 'function') {
      try {
        const list = this.track.getColliders();
        if (Array.isArray(list)) return list;
      } catch {
        return [];
      }
    }
    return [];
  }

  _triggerCallout(text, duration = 1.6, color = '') {
    this.eventCallout = text;
    if (typeof duration === 'string') {
      this.eventCalloutColor = duration;
      this._calloutTimer = 1.6;
    } else {
      this.eventCalloutColor = typeof color === 'string' ? color : '';
      this._calloutTimer = Number.isFinite(duration) ? duration : 1.6;
    }
  }

  _awardFlow(points, incrementCombo = false) {
    const basePts = Math.round(finite(points, 0));
    if (basePts > 0) {
      if (incrementCombo) {
        if (this.flowDecay > 0) {
          this.flowMultiplier = clamp(this.flowMultiplier + 1.0, FLOW_MULTIPLIER_MIN, FLOW_MULTIPLIER_MAX);
        }
        this.flowDecay = 1.0;
      }
      const mult = Math.round(clamp(this.flowMultiplier, FLOW_MULTIPLIER_MIN, FLOW_MULTIPLIER_MAX));
      this.flowScore += basePts * mult;
      this.trickCount += 1;
    }
  }

  _beginCrash(impactVal, calloutLabel = 'ПАДЕНИЕ!', normalX = 0, normalZ = 0) {
    if (this.finished) return;
    const reason = typeof calloutLabel === 'string' && calloutLabel.length > 0 ? calloutLabel : 'ПАДЕНИЕ!';
    const rawNx = finite(normalX, 0);
    const rawNz = finite(normalZ, 0);
    const nLen = Math.hypot(rawNx, rawNz);
    const normX = nLen > 1e-5 ? rawNx / nLen : -Math.sin(this.yaw);
    const normZ = nLen > 1e-5 ? rawNz / nLen : -Math.cos(this.yaw);
    const nFinalLen = Math.hypot(normX, normZ);
    const outNx = nFinalLen > 1e-5 ? normX / nFinalLen : 0;
    const outNz = nFinalLen > 1e-5 ? normZ / nFinalLen : 1;

    // Capture pre-crash velocities and world pose BEFORE damping
    this._crashEventId += 1;
    if (!this._crashEvent) {
      this._crashEvent = {
        id: 0,
        reason: '',
        impactSpeed: 0,
        preVx: 0,
        preVy: 0,
        preVz: 0,
        normalX: 0,
        normalZ: 1,
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        pitch: 0,
        roll: 0,
      };
    }
    const ev = this._crashEvent;
    ev.id = this._crashEventId;
    ev.reason = reason;
    ev.impactSpeed = Math.abs(finite(impactVal, 0));
    ev.preVx = finite(this.vx, 0);
    ev.preVy = finite(this.vy, 0);
    ev.preVz = finite(this.vz, 0);
    ev.normalX = outNx;
    ev.normalZ = outNz;
    ev.x = finite(this.x, 0);
    ev.y = finite(this.y, 0);
    ev.z = finite(this.z, 0);
    ev.yaw = finite(this.yaw, 0);
    ev.pitch = finite(this.pitch, 0);
    ev.roll = finite(this.roll, 0);

    this.crashTimer = CRASH_RAGDOLL_DURATION_SEC;
    this._crashDuration = CRASH_RAGDOLL_DURATION_SEC;
    this._crashElapsed = 0;
    this._crashReason = reason;
    this._crashRestartReady = false;
    this.hadCrash = true;
    this._analyticsCrashCount += 1;
    this.flowMultiplier = FLOW_MULTIPLIER_MIN;
    this.flowDecay = 0;
    this.mudAccumRate = 0;
    this.roostIntensity = 0;
    this.vx *= 0.25;
    this.vz *= 0.25;
    this.vy = Math.max(this.vy * 0.25, 1.5);
    this.hitImpact = 1.0;
    this._forkVel += 9.0;
    this._rearVel += 7.0;
    this._driftTimer = 0;
    this._hardBrakeSteerTimer = 0;
    this._offTrackTimer = 0;
    this._manualHoldTimer = 0;
    this._manualFlowTickTimer = 0;
    this._manualChainCount = 0;
    this._manualChainCooldownTimer = 0;
    this._wasManualPull = false;
    this._manualBalance = 0;
    this._manualStumbleTimer = 0;
    this._launchedFromFeature = false;
    this._triggerCallout(reason, CRASH_RAGDOLL_DURATION_SEC);
  }

  /**
   * Manually trigger a realistic ragdoll bail/ejection at the current speed.
   * Only activates while the run is in progress and not already crashed.
   * @param {string} [reason='ПАДЕНИЕ!']
   * @returns {boolean} True if the bail was triggered.
   */
  triggerBail(reason = 'ПАДЕНИЕ!') {
    if (this.finished || this.crashTimer > 0 || this._crashRestartReady) {
      return false;
    }
    const curSpd = Math.hypot(this.vx, this.vz);
    this._beginCrash(-Math.max(curSpd, 6.0), reason, -Math.sin(this.yaw), -Math.cos(this.yaw));
    return true;
  }

  /**
   * Switch the active track and reset the bike to the new track's start pose.
   * Ensures subsequent reset() calls with no arguments stay on the new track.
   * @param {object} track Track instance
   * @param {object|null} [startPose=null] Optional start pose { x, y, z, yaw }
   */
  setTrack(track, startPose = null) {
    this.track = track || {};
    this._startPose = startPose ? { ...startPose } : (track?.startPose ? { ...track.startPose } : this._startPose);
    return this.reset(this._startPose);
  }

  /**
   * Reset physics state for a full new run at the given pose (or constructor startPose).
   * @param {object} [pose]
   */
  reset(pose = null) {
    const p = pose && typeof pose === 'object' ? pose : (this._startPose || {});
    this._initDefaults();
    this._accumulator = 0;

    this.x = finite(p.x, 0);
    this.z = finite(p.z, 0);
    this.yaw = finite(p.yaw, 0);

    const surf = this._querySurfaceInto(this.x, this.z, this._surfCenter);
    this.surface = surf.surface;
    this.offTrack = !surf.onTrack || surf.surface === 'offtrack';
    this._prevSurface = surf.surface;
    this._prevGroundY = surf.y;
    const initFx = Math.sin(this.yaw);
    const initFz = Math.cos(this.yaw);
    const initFront = this._querySurfaceInto(this.x + initFx * HALF_WHEELBASE, this.z + initFz * HALF_WHEELBASE, this._surfFront);
    const initRear = this._querySurfaceInto(this.x - initFx * HALF_WHEELBASE, this.z - initFz * HALF_WHEELBASE, this._surfRear);
    this._prevFrontGroundY = initFront.y;
    this._prevRearGroundY = initRear.y;
    const initDualY = Math.max(0.5 * (initFront.y + initRear.y), surf.y - 0.04);
    this._prevDualGroundY = initDualY;
    this.y = Number.isFinite(p.y) ? p.y : initDualY;
    const initGroundPitch = Math.atan2(initFront.y - initRear.y, WHEELBASE);
    this.pitch = initGroundPitch;
    this._prevPitch = initGroundPitch;
    this._prevGroundPitch = initGroundPitch;

    this._startZ = Number.isFinite(this.track.startZ) ? this.track.startZ : 8;
    if (Number.isFinite(this.track.finishZ)) {
      this._finishZ = this.track.finishZ;
    } else if (Number.isFinite(this.track.length) && this.track.length > 0) {
      // Determine direction from initial yaw (forward = [sin(yaw), cos(yaw)])
      const fz = Math.cos(this.yaw);
      this._finishZ = this._startZ + (fz >= 0 ? this.track.length : -this.track.length);
    } else {
      this._finishZ = this._startZ + 500;
    }
    this._finishDir = this._finishZ >= this._startZ ? 1 : -1;

    return this.getState();
  }

  /**
   * Move the bike back onto the trail centerline without resetting run timing or stats.
   * Preserves elapsedSec, _startZ, _nextSplitIdx, topSpeedKmh, totalAirtimeSec,
   * flowScore, trickCount, hadCrash, and stamina01.
   * @param {object} [pose] { x, y, z, yaw }
   * @param {number} [recoverySpeedMs=0] Optional forward rolling speed on recovery (used by tiered crash recovery)
   */
  reposition(pose = null, recoverySpeedMs = 0) {
    const fallback = this._getCenterlinePose();
    const p = pose && typeof pose === 'object' ? pose : fallback;

    this.x = finite(p.x, fallback.x);
    this.z = finite(p.z, fallback.z);
    this.yaw = finite(p.yaw, fallback.yaw);

    const surf = this._querySurface(this.x, this.z);

    const rollSpeed = Math.max(0, finite(recoverySpeedMs, 0));
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);

    // Apply optional rolling recovery velocity along centerline yaw
    this.vx = fx * rollSpeed;
    this.vy = 0;
    this.vz = fz * rollSpeed;
    this.pitch = 0;
    this.roll = 0;
    this.steerAngle = 0;
    this.airtime = 0;
    this.crashTimer = 0;
    this._crashRestartReady = false;
    this._crashElapsed = 0;
    this._crashReason = '';
    if (this._crashEvent) {
      this._crashEvent.id = 0;
      this._crashEvent.reason = '';
      this._crashEvent.impactSpeed = 0;
      this._crashEvent.preVx = 0;
      this._crashEvent.preVy = 0;
      this._crashEvent.preVz = 0;
      this._crashEvent.normalX = 0;
      this._crashEvent.normalZ = 1;
      this._crashEvent.x = 0;
      this._crashEvent.y = 0;
      this._crashEvent.z = 0;
      this._crashEvent.yaw = 0;
      this._crashEvent.pitch = 0;
      this._crashEvent.roll = 0;
    }

    // Zero dynamic helper velocities/controls cleanly
    this.speedMs = rollSpeed;
    this.speedKmh = rollSpeed * 3.6;
    this.gear = rollSpeed >= 20 / 3.6 ? 2 : 1;
    this.brakeFront = 0;
    this.brakeRear = 0;
    this.frontWashout01 = 0;
    this.rearLock01 = 0;
    this._frontOtbTimer = 0;
    this.wobbleAmp = 0;
    this.wobblePhase = 0;
    this.wobbleActive = false;
    this._wobbleCritTimer = 0;
    this._prevSteerInput = 0;
    this.casingIntensity = 0;
    this.lastLandingType = 'none';
    this.pumpPhase = 'idle';
    this.pumpTimingScore = 0;
    this._pumpHoldDuration = 0;
    this._pumpReleasePhaseTimer = 0;
    this._pumpOverheld = false;
    this.onWetRoot = false;
    this.wetRootSlip = 0;
    this.offCamberRad = 0;
    this.onOffCamber = false;
    this.onALine = false;
    this.aLineRisk = 0;
    this.lastSplitChoice = '';
    this._lastRecordedSplitId = null;
    this._lastRecordedLineChoice = null;
    this.isGrounded = true;
    this._rollVel = 0;
    this._forkVel = 0;
    this._rearVel = 0;
    this.forkCompression = 0;
    this.rearCompression = 0;
    this.mudAccumRate = 0;
    this.roostIntensity = 0;
    this.hitImpact = 0;
    this.frontSuspComp = this.forkCompression;
    this.rearSuspComp = this.rearCompression;
    this._frontWheelLoad01 = 0.5;
    this._rearWheelLoad01 = 0.5;
    this.tireLoadFront = 0.95;
    this.tireLoadRear = 1.05;
    this.brakeDive = 0;
    this.rearSlipAngle = 0;
    this.barTwitch = 0;
    this._barTwitchVel = 0;
    this.counterSteerBar = 0;
    this.bottomOutIntensity = 0;
    this.impactG = 0;
    this._counterPumpTimer = 0;
    this.counterPumpSuccess = false;
    this.whipSnapIntensity = 0;
    this.cornerLoad01 = 0;
    this._manualBias = 0;
    this._steerImpulse = 0;
    this._airWhipAngle = 0;
    this._peakAirWhip = 0;
    this._maxAirWhipAbs = 0;
    this.airWhipPeak = 0;
    this._scrubArmTimer = 0;
    this.scrubActive = false;
    this.scrubIntensity = 0;
    this.airRoll = 0;
    this._scrubbedTakeoff = false;
    this.slopePitchTarget = 0;
    this.pitchError = 0;
    this.pitchMatch01 = 1;
    this._launchedFromFeature = false;
    this._driftTimer = 0;
    this._hardBrakeSteerTimer = 0;
    this._offTrackTimer = 0;
    this._manualHoldTimer = 0;
    this._manualFlowTickTimer = 0;
    this._manualChainCount = 0;
    this._manualChainCooldownTimer = 0;
    this._wasManualPull = false;
    this._manualBalance = 0;
    this._manualStumbleTimer = 0;
    this._preload = 0;
    this._pumpCompression = 0;
    this._wasPumping = false;
    this._wasPumpHolding = false;
    this._pumpActive = false;
    this._pumpZoneQuality = 0.15;
    this._pumpReleaseCooldown = 0;
    this._airPeakHeightAboveGround = 0;
    if (this._nearbyObstacles) this._nearbyObstacles.length = 0;
    this._lastObstacleHit = null;
    this._obstacleScrapeCooldown = 0;
    this._recentLandingTimer = 0;
    this._isDrifting = false;
    this._lastVRight = 0;
    this._jumpCooldown = 0.2;
    this._launchSnapGraceSec = 0;
    this._wasOnKicker = false;
    this._wasOnDrop = false;
    this._kickerExitTimer = 0;
    this._peakLipPitch = 0;
    this._brakeHoldTimer = 0;
    this._activeLineChoice = null;
    this._activeSplitId = null;
    this._aLineTimeSec = 0;
    this._accumulator = 0;

    // Update surface tracking at the new centerline pose
    this.surface = surf.surface;
    this.offTrack = !surf.onTrack || surf.surface === 'offtrack';
    this._prevSurface = surf.surface;
    this._prevGroundY = surf.y;
    const rFront = this._querySurfaceInto(this.x + fx * HALF_WHEELBASE, this.z + fz * HALF_WHEELBASE, this._surfFront);
    const rRear = this._querySurfaceInto(this.x - fx * HALF_WHEELBASE, this.z - fz * HALF_WHEELBASE, this._surfRear);
    this._prevFrontGroundY = rFront.y;
    this._prevRearGroundY = rRear.y;
    const rDualY = Math.max(0.5 * (rFront.y + rRear.y), surf.y - 0.04);
    this._prevDualGroundY = rDualY;
    this.y = Number.isFinite(p.y) ? p.y : rDualY;
    const rGroundPitch = Math.atan2(rFront.y - rRear.y, WHEELBASE);
    this.pitch = rGroundPitch;
    this._prevPitch = rGroundPitch;
    this._prevGroundPitch = rGroundPitch;

    return this.getState();
  }

  /**
   * Apply a fair time penalty (e.g. manual R reposition) while a run is active.
   * @param {number} seconds Positive penalty duration in seconds.
   * @returns {number} Updated elapsedSec.
   */
  addTimePenalty(seconds) {
    const sec = finite(seconds, 0);
    if (sec > 0 && !this.finished) {
      this.elapsedSec += sec;
      this._triggerCallout(`+${sec.toFixed(1)}s PENALTY`, 1.2);
    }
    return this.elapsedSec;
  }

  /**
   * Advance the simulation by dt seconds using a fixed 120 Hz substep integrator.
   * @param {number} dt Frame delta time in seconds (clamped to [0, 0.05])
   * @param {object} [input] { steer, pedal, brake, pump, pumpHold, drift, manual }
   */
  update(dt, input = {}) {
    const safeDt = clamp(finite(dt, 0), 0, MAX_FRAME_DT);
    const inObj = input && typeof input === 'object' ? input : null;
    const safeInput = this._safeInput;
    if (inObj) {
      safeInput.steer = clamp(finite(inObj.steer, 0), -1, 1);
      const pedalVal = clamp(finite(inObj.pedal, 0), 0, 1);
      safeInput.pedal = pedalVal;
      safeInput.throttle = clamp(finite(inObj.throttle, pedalVal), 0, 1);
      const rawBrake = clamp(finite(inObj.brake, 0), 0, 1);
      let bf = clamp(finite(inObj.brakeFront, 0), 0, 1);
      let br = clamp(finite(inObj.brakeRear, 0), 0, 1);
      if (bf === 0 && br === 0 && rawBrake > 0) {
        bf = rawBrake * 0.55;
        br = rawBrake * 0.45;
      }
      safeInput.brakeFront = bf;
      safeInput.brakeRear = br;
      safeInput.brake = Math.max(rawBrake, Math.min(1, bf + br));
      safeInput.pump = finite(inObj.pump, 0) > 0.5 ? 1 : 0;
      safeInput.pumpHold = clamp(finite(inObj.pumpHold, inObj.pumpHold === true ? 1 : 0), 0, 1);
      safeInput.drift = clamp(finite(inObj.drift, inObj.drift === true ? 1 : 0), 0, 1);
      safeInput.manual = clamp(finite(inObj.manual, inObj.manual === true ? 1 : 0), 0, 1);
    } else {
      safeInput.steer = 0;
      safeInput.pedal = 0;
      safeInput.throttle = 0;
      safeInput.brake = 0;
      safeInput.brakeFront = 0;
      safeInput.brakeRear = 0;
      safeInput.pump = 0;
      safeInput.pumpHold = 0;
      safeInput.drift = 0;
      safeInput.manual = 0;
    }

    this._accumulator += safeDt;
    // Safety cap on accumulator to prevent runaway loops
    if (this._accumulator > MAX_FRAME_DT * 2) {
      this._accumulator = MAX_FRAME_DT * 2;
    }

    let steps = 0;
    while (this._accumulator >= FIXED_DT && steps < 12) {
      this._step(FIXED_DT, safeInput);
      this._accumulator -= FIXED_DT;
      steps++;
    }

    return this.getState();
  }

  _step(dt, input) {
    if (!this.finished) {
      this.elapsedSec += dt;
    }
    this._lastLandingTimer += dt;
    this._recentLandingTimer = Math.max(0, this._recentLandingTimer - dt);
    this._jumpCooldown = Math.max(0, this._jumpCooldown - dt);
    this._launchSnapGraceSec = Math.max(0, this._launchSnapGraceSec - dt);
    this._scrubArmTimer = Math.max(0, this._scrubArmTimer - dt);
    this._pumpBoostCooldown = Math.max(0, this._pumpBoostCooldown - dt);
    this._pumpReleaseCooldown = Math.max(0, this._pumpReleaseCooldown - dt);
    this._obstacleScrapeCooldown = Math.max(0, this._obstacleScrapeCooldown - dt);
    if (input.brake > 0.5) {
      this._brakeHoldTimer += dt;
    } else {
      this._brakeHoldTimer = 0;
    }

    if (this._calloutTimer > 0) {
      this._calloutTimer -= dt;
      if (this._calloutTimer <= 0) {
        this._calloutTimer = 0;
        this.eventCallout = '';
      }
    }

    // Decay hit impact indicator smoothly
    this.hitImpact = Math.max(0, this.hitImpact - dt * 2.8);
    // Decay v21 impact, bottom-out, counter-pump, and whip-snap timers
    this.bottomOutIntensity = Math.max(0, this.bottomOutIntensity - dt * 3.0);
    this.impactG = Math.max(0, this.impactG * Math.max(0, 1 - dt * 4.5) - dt * 0.5);
    this._counterPumpTimer = Math.max(0, this._counterPumpTimer - dt);
    this.counterPumpSuccess = this._counterPumpTimer > 0;
    this.whipSnapIntensity = Math.max(0, this.whipSnapIntensity - dt * (1.0 / 0.30));
    this.casingIntensity = Math.max(0, this.casingIntensity - dt * 0.9);
    if (this._pumpReleasePhaseTimer > 0) {
      this._pumpReleasePhaseTimer = Math.max(0, this._pumpReleasePhaseTimer - dt);
      if (this._pumpReleasePhaseTimer <= 0 && this.pumpPhase === 'release') {
        this.pumpPhase = 'idle';
      }
    }

    // Handle active crash / ragdoll ejection until full-run restart is triggered by main.js
    if (this.crashTimer > 0 || this._crashRestartReady) {
      if (this.crashTimer > 0) {
        this._crashElapsed += dt;
        this.crashTimer = Math.max(0, this.crashTimer - dt);
        if (this.crashTimer <= 0) {
          this._crashRestartReady = true;
        }
      } else {
        this._crashElapsed += dt;
      }

      this._isPedaling = false;
      this._isDrifting = false;
      this._lastVRight = 0;
      this.brakeFront = 0;
      this.brakeRear = 0;
      this.frontWashout01 = 0;
      this.rearLock01 = 0;
      this._frontOtbTimer = 0;
      this.wobbleAmp = 0;
      this.wobbleActive = false;
      this._wobbleCritTimer = 0;

      // Gently damp fallback velocity telemetry while RiderRagdollSystem drives bikeRig.group
      const halt = Math.max(0, 1 - dt * 2.2);
      this.vx *= halt;
      this.vz *= halt;
      this.x += this.vx * dt;
      this.z += this.vz * dt;

      const cSurf = this._querySurfaceInto(this.x, this.z, this._surfCenter);
      if (this.y > cSurf.y) {
        this.vy -= GRAVITY * dt;
        this.y = Math.max(cSurf.y, this.y + this.vy * dt);
      } else {
        this.y = cSurf.y;
        this.vy = 0;
      }

      const tumblePhase = this._crashElapsed * 11.0;
      this.roll = Math.sin(tumblePhase) * MAX_ROLL * 1.1;
      this.pitch = Math.cos(tumblePhase * 0.85) * 0.35;
      this.speedMs = Math.hypot(this.vx, this.vz);
      this.speedKmh = this.speedMs * 3.6;
      return;
    }

    // Query surface at current center position (zero-GC)
    const surf = this._querySurfaceInto(this.x, this.z, this._surfCenter);
    const sProps = safeSurfaceProps(surf.onTrack ? surf.surface : 'offtrack');
    this.surface = surf.surface;
    this.offTrack = !surf.onTrack || surf.surface === 'offtrack';
    this._activeLineChoice = !this.offTrack ? (surf.lineChoice || null) : null;

    // v36 Surface telemetry: Wet roots, Off-camber, A-Line vs B-Line split choice
    this.onWetRoot = Boolean(this.isGrounded && surf.onWetRoot);
    this.wetRootSlip = this.onWetRoot ? clamp(surf.wetRootSlip, 0, 1) : 0;
    this.offCamberRad = clamp(surf.offCamberRad, -0.65, 0.65);
    this.onOffCamber = this.isGrounded && Math.abs(this.offCamberRad) > 0.03;
    this.onALine = Boolean(!this.offTrack && (surf.onALine || surf.lineChoice === 'a_line'));
    this.aLineRisk = this.onALine ? clamp(surf.aLineRisk > 0 ? surf.aLineRisk : 0.65, 0, 1) : 0;
    if (!this.offTrack && (surf.lineChoice === 'a_line' || surf.lineChoice === 'b_line' || surf.onALine)) {
      const choiceLabel = (surf.onALine || surf.lineChoice === 'a_line') ? 'A-LINE' : 'B-LINE';
      const splitKey = surf.splitId || choiceLabel;
      if (this._lastRecordedSplitId !== splitKey || this._lastRecordedLineChoice !== choiceLabel) {
        this._lastRecordedSplitId = splitKey;
        this._lastRecordedLineChoice = choiceLabel;
        this.lastSplitChoice = choiceLabel;
        this.splitChoiceSeq += 1;
        if (choiceLabel === 'A-LINE') {
          this._analyticsALineCount += 1;
        }
      }
    } else if (!surf.splitId && !surf.lineChoice && !surf.onALine) {
      this._lastRecordedSplitId = null;
      this._lastRecordedLineChoice = null;
    }

    // A-Line split progress & Flow bonus (+250 base + multiplier step after 0.65s clean riding > 7 m/s)
    if (this.isGrounded && !this.offTrack && surf.lineChoice === 'a_line' && this.speedMs > 7.0 && this.crashTimer <= 0) {
      if (surf.splitId) {
        if (this._activeSplitId !== surf.splitId) {
          this._activeSplitId = surf.splitId;
          this._aLineTimeSec = 0;
        }
        this._aLineTimeSec += dt;
        if (this._aLineTimeSec >= 0.65 && !this._awardedSplits.has(surf.splitId)) {
          this._awardedSplits.add(surf.splitId);
          this._awardFlow(FLOW_POINTS.aLineBonus, true);
          this._triggerCallout('ПРО-ЛИНИЯ!', 1.5);
        }
      } else {
        this._activeSplitId = null;
        this._aLineTimeSec = 0;
      }
    } else if (!this.isGrounded && surf.lineChoice === 'a_line' && !this.offTrack) {
      // Keep active split progress while briefly airborne over a jump inside the A-Line
    } else {
      this._activeSplitId = null;
      this._aLineTimeSec = 0;
    }

    // Callouts & flow combo rewards for special surfaces and Pro Line
    if (this.isGrounded) {
      if (!this.offTrack && surf.surface === 'wallride' && this.elapsedSec - this._lastWallrideCallout > 4.0 && this.speedMs > 2.0) {
        this._lastWallrideCallout = this.elapsedSec;
        this._awardFlow(FLOW_POINTS.wallride, true);
        this._triggerCallout('WALL-RIDE!', 1.4);
      } else if (surf.surface === 'rock' && this._prevSurface !== 'rock' && this.elapsedSec - this._lastRockCallout > 5.0 && this.speedMs > 3.0) {
        this._lastRockCallout = this.elapsedSec;
        this._awardFlow(FLOW_POINTS.rockGarden, true);
        this._triggerCallout('ROCK GARDEN!', 1.3);
      }
    }
    this._prevSurface = surf.surface;

    // Bike horizontal basis vectors:
    // forward = (sin(yaw), cos(yaw)), leftVec (rx, rz) = (cos(yaw), -sin(yaw)) (+X when yaw=0)
    let fx = Math.sin(this.yaw);
    let fz = Math.cos(this.yaw);
    let rx = Math.cos(this.yaw);
    let rz = -Math.sin(this.yaw);

    // Project velocity onto bike forward & left axes
    let vForward = this.vx * fx + this.vz * fz;
    let vRight = this.vx * rx + this.vz * rz;
    const speedHoriz = Math.hypot(this.vx, this.vz);

    // Progressive trail-braking vs intentional drift:
    // Explicit drift trigger (Shift) breaks traction immediately; otherwise brake+steer allows clean
    // trail-braking until sharp steering + strong braking is sustained at high speed.
    const hardBrakeSteer =
      this.isGrounded &&
      input.brake >= DRIFT_TRIGGER_BRAKE &&
      Math.abs(input.steer) >= DRIFT_TRIGGER_STEER &&
      speedHoriz >= DRIFT_TRIGGER_SPEED_MS;
    if (hardBrakeSteer) {
      this._hardBrakeSteerTimer += dt;
    } else {
      this._hardBrakeSteerTimer = Math.max(0, this._hardBrakeSteerTimer - dt * 2.5);
    }

    const isDrifting = this.isGrounded && (
      input.drift > 0.5 ||
      this._hardBrakeSteerTimer >= DRIFT_COMMIT_TIME_SEC
    );
    const isTrailBraking = this.isGrounded && !isDrifting && input.brake > 0.05 && Math.abs(input.steer) > 0.15;

    if (isDrifting) {
      this._driftTimer += dt;
    } else {
      this._driftTimer = 0;
    }

    // Track sustained off-track riding and actively decay/break Flow combo
    if (this.isGrounded && this.offTrack) {
      this._offTrackTimer += dt;
      if (this._offTrackTimer >= OFFTRACK_COMBO_BREAK_SEC) {
        this.flowMultiplier = FLOW_MULTIPLIER_MIN;
        this.flowDecay = 0;
        this._manualChainCount = 0;
      }
    } else {
      this._offTrackTimer = 0;
    }

    // Decay live flow combo timer over ~4.5s of straight/flat riding (faster under heavy braking or off-track)
    if (this.flowDecay > 0) {
      let decayMult = 1.0;
      if (this.isGrounded && this.offTrack) {
        decayMult = FLOW_DECAY_OFFTRACK_MULT;
      } else if (this.isGrounded && input.brake > 0.55 && !isDrifting) {
        decayMult = FLOW_DECAY_BRAKE_MULT;
      }
      this.flowDecay = Math.max(0, this.flowDecay - (dt / FLOW_DECAY_DURATION_SEC) * decayMult);
      if (this.flowDecay <= 0) {
        this.flowMultiplier = FLOW_MULTIPLIER_MIN;
      }
    }

    if (isDrifting && speedHoriz > 5.0 && Math.abs(input.steer) > 0.25 && this.elapsedSec - this._lastDriftCallout > 2.2) {
      this._lastDriftCallout = this.elapsedSec;
      this._awardFlow(FLOW_POINTS.drift, true);
      this._triggerCallout('DRIFT!', 1.1);
    }

    // -----------------------------------------------------------------
    // 1. Lean-to-Steer Dynamics, Berm Rail-Carving & Air Whip
    // -----------------------------------------------------------------
    const targetRoll = input.steer * MAX_ROLL;
    const rollStiffness = this.isGrounded ? 68.0 : 28.0;
    const rollDamping = this.isGrounded ? 13.5 : 8.0;
    const rollAcc = (targetRoll - this.roll) * rollStiffness - this._rollVel * rollDamping;
    this._rollVel += rollAcc * dt;
    this.roll = clamp(this.roll + this._rollVel * dt, -MAX_ROLL * 1.08, MAX_ROLL * 1.08);

    // Air whip & scrub/tabletop roll while airborne
    if (!this.isGrounded) {
      const targetWhip = input.steer * MAX_AIR_WHIP;
      const oppositeSteer = input.steer * this._airWhipAngle < -0.02;
      const whipRate = oppositeSteer ? 12.0 : (Math.abs(input.steer) > 0.05 ? 8.0 : 9.5);
      this._airWhipAngle = clamp(lerp(this._airWhipAngle, targetWhip, clamp(dt * whipRate, 0, 1)), -MAX_AIR_WHIP, MAX_AIR_WHIP);
      const absWhipNow = Math.abs(this._airWhipAngle);
      if (absWhipNow > Math.abs(this._peakAirWhip)) {
        this._peakAirWhip = this._airWhipAngle;
      }
      if (absWhipNow > this._maxAirWhipAbs) {
        this._maxAirWhipAbs = absWhipNow;
      }
      if (absWhipNow > this.airWhipPeak) {
        this.airWhipPeak = absWhipNow;
      }

      // Post-takeoff Pro Scrub window (within 0.22s of leaving a lip/kicker/drop with vy > 2.2 m/s)
      if (
        this._launchedFromFeature &&
        !this._scrubbedTakeoff &&
        this._scrubArmTimer > 0 &&
        this.vy > SCRUB_VY_MIN &&
        input.drift > 0.35 &&
        Math.abs(input.steer) > 0.20
      ) {
        this.vy *= SCRUB_VY_CUT;
        this.vx += fx * SCRUB_SPEED_CARRY;
        this.vz += fz * SCRUB_SPEED_CARRY;
        const spdScrub = Math.hypot(this.vx, this.vz);
        if (spdScrub > MAX_SPEED_MS) {
          const s = MAX_SPEED_MS / spdScrub;
          this.vx *= s;
          this.vz *= s;
        }
        this.airRoll = clamp(-Math.sign(input.steer) * 0.56, -MAX_AIR_ROLL, MAX_AIR_ROLL);
        this.scrubActive = true;
        this._scrubbedTakeoff = true;
        this._scrubArmTimer = 0;
        this._awardFlow(FLOW_POINTS.scrub, true);
        this._triggerCallout('СКРАБ!', 1.5);
      }

      // Mid-air scrub / tabletop roll: Shift (drift > 0.35) + steer rolls bike; release smoothly levels at ~6.5 rad/s
      if (input.drift > 0.35 && Math.abs(input.steer) > 0.05) {
        const targetAirRoll = clamp(-input.steer * MAX_AIR_ROLL, -MAX_AIR_ROLL, MAX_AIR_ROLL);
        this.airRoll = clamp(lerp(this.airRoll, targetAirRoll, clamp(dt * 8.5, 0, 1)), -MAX_AIR_ROLL, MAX_AIR_ROLL);
        this.scrubActive = true;
      } else {
        this.airRoll = clamp(lerp(this.airRoll, 0, clamp(dt * SCRUB_LEVEL_RETURN_RATE, 0, 1)), -MAX_AIR_ROLL, MAX_AIR_ROLL);
        if (Math.abs(this.airRoll) < 0.03) {
          this.airRoll = 0;
        }
        this.scrubActive = false;
      }
      this.scrubIntensity = clamp(Math.abs(this.airRoll) / MAX_AIR_ROLL, 0, 1);
    } else {
      this._airWhipAngle = lerp(this._airWhipAngle, 0, clamp(dt * 12.0, 0, 1));
      this.airRoll = lerp(this.airRoll, 0, clamp(dt * 12.0, 0, 1));
      if (Math.abs(this.airRoll) < 0.01) this.airRoll = 0;
      this.scrubActive = false;
      this.scrubIntensity = clamp(Math.abs(this.airRoll) / MAX_AIR_ROLL, 0, 1);
    }

    // Project terrain normal onto bike's LEFT vector (rx, rz) for berm / wall-ride assist.
    const rightDotN = rx * surf.nx + rz * surf.nz;
    const bankGain = surf.surface === 'wallride' ? 1.18 : 1.0;
    const bankAssist = this.isGrounded
      ? clamp((rightDotN * 1.35 - Math.sin(surf.bankAngle) * 0.45) * bankGain, -1.65, 1.65)
      : 0;

    // Cornering yaw rate: lean-driven at speed + responsive low-speed handlebar steering
    const absSpd = Math.abs(vForward);
    const speedFactor = clamp(absSpd / 12.0, 0, 1);
    const highSpeedBlend = clamp(absSpd / 6.0, 0, 1);
    const dirSign = vForward >= -0.2 ? 1 : -1;

    // Live cornering G-load metric (0..1) for suspension compression, audio & VFX
    const targetCornerLoad = this.isGrounded
      ? clamp((Math.abs(this.roll / MAX_ROLL) * 0.62 + Math.abs(bankAssist) * 0.42) * highSpeedBlend, 0, 1)
      : 0;
    this.cornerLoad01 = lerp(this.cornerLoad01, targetCornerLoad, clamp(dt * 14.0, 0, 1));

    // Berm Flow combo trigger when carving cleanly through a banked corner at speed
    if (
      this.isGrounded &&
      !this.offTrack &&
      surf.surface !== 'wallride' &&
      Math.abs(surf.bankAngle) > 0.14 &&
      this.cornerLoad01 > 0.52 &&
      speedHoriz > 10.0 &&
      !isDrifting &&
      this.elapsedSec - this._lastBermCallout > 2.6
    ) {
      this._lastBermCallout = this.elapsedSec;
      this._awardFlow(FLOW_POINTS.bermFlow, true);
      this._triggerCallout('BERM FLOW!', 1.2);
    }

    // Live split brake values from input (with Shift-drift forcing rear-wheel lock bias)
    const inBrakeFront = clamp(finite(input.brakeFront, 0), 0, 1);
    const inBrakeRear = clamp(finite(input.brakeRear, 0), 0, 1);
    if (isDrifting) {
      this.brakeRear = Math.max(inBrakeRear, 1.0);
      this.brakeFront = Math.max(inBrakeFront, 0.15);
    } else {
      this.brakeFront = inBrakeFront;
      this.brakeRear = inBrakeRear;
    }

    // Rear-wheel lockup (brakeRear > 0.55 at > 18 km/h = 5.0 m/s) for controlled cuttie/drift
    if (this.isGrounded && this.brakeRear > 0.55 && absSpd > 5.0) {
      const lockTarget = clamp((this.brakeRear - 0.55) / 0.45, 0.25, 1.0);
      this.rearLock01 = clamp(this.rearLock01 + dt * (2.6 + lockTarget * 2.2), 0, 1);
    } else {
      this.rearLock01 = Math.max(0, this.rearLock01 - dt * 3.8);
    }
    const rearCuttyActive = this.isGrounded && this.rearLock01 > 0.25;

    // Front washout buildup: over-braking front in lean (>0.24 rad), on wet roots, or on off-camber
    const frontWashRisk =
      this.isGrounded &&
      this.brakeFront > 0.22 &&
      absSpd > 4.0 &&
      (Math.abs(this.roll) > 0.24 || this.onWetRoot || this.onOffCamber);
    if (frontWashRisk) {
      const leanFactor = Math.max(0, Math.abs(this.roll) - 0.24) * 2.8;
      const rootFactor = this.onWetRoot ? (0.8 + this.wetRootSlip * 1.4) : 0;
      const camberFactor = this.onOffCamber ? Math.abs(this.offCamberRad) * 3.2 : 0;
      const washRate = this.brakeFront * (0.55 + leanFactor + rootFactor + camberFactor);
      this.frontWashout01 = clamp(this.frontWashout01 + washRate * dt, 0, 1);
    } else {
      this.frontWashout01 = Math.max(0, this.frontWashout01 - dt * (this.onWetRoot ? 0.9 : 2.1));
    }

    // Critical front washout crash (> 0.88 at > 28 km/h = 7.78 m/s)
    if (this.isGrounded && this.frontWashout01 > 0.88 && absSpd > 7.78 && this.crashTimer <= 0) {
      const washDir = Math.sign(this.roll || input.steer || 1);
      this._beginCrash(-absSpd * 0.72, 'СРЫВ ПЕРЕДА!', -rx * washDir, -rz * washDir);
      return;
    }

    // Compute smooth brakeDive (0..1) and dynamic normal load transfer (front loads up to 1.45, rear unloads to 0.55)
    const targetBrakeDive = this.isGrounded
      ? clamp((this.brakeFront * 0.95 + this.brakeRear * 0.22) * clamp(absSpd / 4.0, 0, 1), 0, 1)
      : 0;
    this.brakeDive = lerp(this.brakeDive, targetBrakeDive, clamp(dt * 12.0, 0, 1));
    const manualLoadShift = this.isGrounded ? clamp(this._manualBias * 0.45, -0.45, 0.35) : 0;
    const targetTireLoadFront = this.isGrounded
      ? clamp(0.95 + this.brakeDive * 0.50 + this.cornerLoad01 * 0.10 + manualLoadShift, 0.3, 1.45)
      : 0.3;
    const targetTireLoadRear = this.isGrounded
      ? clamp(1.05 - this.brakeDive * 0.50 + this.cornerLoad01 * 0.10 - manualLoadShift * 0.9, 0.55, 1.6)
      : 0.3;
    this.tireLoadFront = lerp(this.tireLoadFront, targetTireLoadFront, clamp(dt * 12.0, 0, 1));
    this.tireLoadRear = lerp(this.tireLoadRear, targetTireLoadRear, clamp(dt * 12.0, 0, 1));

    // Couple tire traction & cornering bite to actual front/rear suspension load
    // Compressed suspension = more berm grip; topped-out/unloaded wheel = looser
    this._frontWheelLoad01 = this.isGrounded ? clamp(this.forkCompression * 1.25 + 0.15, 0.15, 1.35) : 0;
    this._rearWheelLoad01 = this.isGrounded ? clamp(this.rearCompression * 1.25 + 0.15, 0.15, 1.35) : 0;
    const avgWheelLoad = 0.5 * (this._frontWheelLoad01 + this._rearWheelLoad01);
    const suspGripMult = this.isGrounded ? clamp(0.68 + 0.46 * avgWheelLoad, 0.68, 1.22) : 0.4;

    // Terrain-relative lean envelope: expand grip budget on banked berms aligned with berm normal, narrow slightly on off-camber
    const absBank = Math.abs(surf.bankAngle);
    const bankAligned = (input.steer * bankAssist) >= -0.02;
    const leanEnvelopeMult = surf.surface === 'wallride'
      ? 1.18
      : (absBank > 0.08
          ? (bankAligned ? clamp(1.0 + absBank * 0.55, 1.0, 1.22) : 0.86)
          : (Math.abs(rightDotN) > 0.06 && !bankAligned ? 0.86 : 1.0));

    // Grounded grip factor enhanced by banking on berms / wall-rides (capped at BANK_GRIP_BOOST_MAX), suspension load, and active pump compression
    const bankGripBoost = surf.surface === 'wallride'
      ? Math.min(BANK_GRIP_BOOST_MAX, 1.24)
      : Math.min(BANK_GRIP_BOOST_MAX, 1.0 + Math.abs(bankAssist) * 0.48 + absBank * 0.45);
    const pumpActiveNow = this.isGrounded && input.pumpHold > 0.1;
    const pumpCornerGripMult = pumpActiveNow ? (1.0 + 0.10 * this._pumpCompression) : 1.0;

    // Wet roots grip drop (sharper at shallow crossing angle or under braking)
    let wetRootGripMult = 1.0;
    if (this.onWetRoot) {
      const rootAngleDiff = Math.abs(normalizeAngle(this.yaw - surf.wetRootAngleRad));
      const shallowPenalty = rootAngleDiff < 0.5 ? 0.14 : 0;
      const brakeRootPenalty = (this.brakeFront + this.brakeRear) > 0.25 ? 0.14 : 0;
      wetRootGripMult = clamp(1.0 - this.wetRootSlip * 0.62 - shallowPenalty - brakeRootPenalty, 0.22, 1.0);
    }

    // Overspeeding (> 48 km/h = 13.33 m/s) into a flat/off-camber turn causes real understeer push toward the outer edge/trees
    const isFlatOverspeed = this.isGrounded && surf.surface !== 'wallride' && absBank < 0.08 && absSpd > 13.3 && Math.abs(input.steer) > 0.45;
    const flatWashoutMult = isFlatOverspeed ? clamp(1.0 - (absSpd - 13.3) * 0.068 * Math.abs(input.steer), 0.42, 1.0) : 1.0;
    const washoutSteerMult = 1.0 - this.frontWashout01 * 0.62;
    const effectiveGrip = sProps.grip * bankGripBoost * suspGripMult * flatWashoutMult * leanEnvelopeMult * pumpCornerGripMult * wetRootGripMult * washoutSteerMult;

    // Unified friction circle coupling: (Fx/Fmax)^2 + (Fy/Fmax)^2 <= 1 on unloaded rear wheel
    const rearBrakeRatio = this.isGrounded
      ? clamp(this.brakeRear / Math.max(0.35, this.tireLoadRear * sProps.grip), 0, 0.96)
      : 0;
    const rearLatBudget = Math.sqrt(Math.max(0.12, 1.0 - rearBrakeRatio * rearBrakeRatio));

    // Speed Wobble (high-speed tank-slapper > 14.5 m/s = ~52 km/h)
    const steerDeltaRate = Math.abs(input.steer - this._prevSteerInput) / Math.max(dt, 1e-4);
    this._prevSteerInput = input.steer;
    const isRoughWobbleZone = sProps.chatter > 0.35 || this.onWetRoot || this.onALine || this._recentLandingTimer > 0;
    const wobbleTriggerSpeed = this.isGrounded && absSpd > 14.5;
    const wobbleCounter = input.pumpHold > 0.3 && this.brakeRear > 0.15 && Math.abs(input.steer) < 0.25;
    if (wobbleTriggerSpeed) {
      let wobbleRate = -0.32;
      if (isRoughWobbleZone) {
        wobbleRate += 0.38 + Math.min(0.45, (absSpd - 14.5) * 0.055);
      }
      if (steerDeltaRate > 4.5) {
        wobbleRate += clamp((steerDeltaRate - 4.5) * 0.08, 0, 0.55);
      }
      if (this.brakeFront > 0.3) {
        // Front brake AMPLIFIES speed wobble!
        wobbleRate += 0.55 + this.brakeFront * 0.75;
      }
      if (wobbleCounter) {
        // Counter-technique rapidly damps wobble
        wobbleRate -= 1.85;
      } else if (input.pumpHold > 0.3) {
        wobbleRate -= 0.55;
      }
      this.wobbleAmp = clamp(this.wobbleAmp + wobbleRate * dt, 0, 1);
    } else {
      this.wobbleAmp = Math.max(0, this.wobbleAmp - dt * 1.4);
    }
    this.wobblePhase = (this.wobblePhase + dt * (28.0 + this.wobbleAmp * 18.0)) % (Math.PI * 200);
    this.wobbleActive = this.wobbleAmp > 0.12;
    const wobbleSteerOsc = this.wobbleActive ? Math.sin(this.wobblePhase) * this.wobbleAmp * 0.14 : 0;

    if (this.isGrounded && this.wobbleAmp > 0.90) {
      this._wobbleCritTimer += dt;
      if (this._wobbleCritTimer >= 0.75 && this.crashTimer <= 0) {
        this._beginCrash(-Math.max(absSpd * 0.85, 11.0), 'ВОБЛИНГ РУЛЯ!', -rx, -rz);
        return;
      }
    } else {
      this._wobbleCritTimer = Math.max(0, this._wobbleCritTimer - dt * 2.0);
    }

    // Lean-to-yaw responsiveness: sharp, confident carving in berms and quick turn-in at speed
    const leanYawRate = (this.roll / MAX_ROLL) * (1.65 + 0.95 * (1 - speedFactor * 0.25)) * dirSign * Math.min(effectiveGrip, 1.5);
    const lowSpeedSteerYaw = input.steer * 1.9 * (1 - highSpeedBlend * 0.72) * clamp(absSpd / 1.5, 0, 1) * dirSign;
    const bermCarveYaw = bankAssist * 0.72 * highSpeedBlend * dirSign;
    // Controlled rear-end swing-out during drift/cuttie, rear lock, combined brake+lean rear slip, or flat overspeed washout
    const combinedBrakeSlide = this.isGrounded && this.brakeDive > 0.35 && Math.abs(this.roll) > 0.14 && absSpd > 4.5;
    const driftYawKick = (isDrifting || rearCuttyActive || isFlatOverspeed || combinedBrakeSlide)
      ? input.steer * (isDrifting ? 0.42 : (rearCuttyActive ? 0.36 * this.rearLock01 : (combinedBrakeSlide ? 0.28 * (1.0 - rearLatBudget) : 0.14))) * highSpeedBlend * dirSign
      : 0;
    // Front washout pushes nose outward (reduces inward turn rate)
    const washoutNosePush = this.isGrounded && this.frontWashout01 > 0.15
      ? -Math.sign(this.roll || input.steer || 1) * this.frontWashout01 * 0.55 * highSpeedBlend
      : 0;

    // Slight slip jitter when heavy braking on loose rock
    const isHeavyRockBrake = this.isGrounded && sProps.grip <= 0.85 && input.brake > 0.35 && absSpd > 2.5;
    const rockSlipYawJitter = isHeavyRockBrake
      ? Math.sin(this._chatterPhase * 2.9) * 0.14 * input.brake
      : 0;

    // Subtle controlled front-end turn-in bite during trail-braking (weight shifts onto front tire)
    const trailBrakeTurnBoost = (isTrailBraking && this.frontWashout01 < 0.25) ? (1.0 + 0.10 * clamp(input.brake, 0, 1)) : 1.0;
    const wobbleYawPerturb = this.isGrounded ? wobbleSteerOsc * 2.2 * highSpeedBlend : 0;
    const totalYawRate = this.isGrounded
      ? ((leanYawRate + lowSpeedSteerYaw) * trailBrakeTurnBoost + bermCarveYaw + driftYawKick + washoutNosePush + rockSlipYawJitter + wobbleYawPerturb)
      : (this.roll / MAX_ROLL) * 0.35; // subtle air yaw adjustment

    this.yaw = normalizeAngle(this.yaw + totalYawRate * dt);

    // Update basis after yaw change
    fx = Math.sin(this.yaw);
    fz = Math.cos(this.yaw);
    rx = Math.cos(this.yaw);
    rz = -Math.sin(this.yaw);

    // Compute rearSlipAngle (rad) from lateral/forward velocity ratio before steering update
    const targetRearSlipAngle = this.isGrounded && absSpd > 1.5
      ? clamp(Math.atan2(vRight, Math.max(1.5, Math.abs(vForward))) * (isDrifting || rearCuttyActive ? 1.2 : 1.0), -0.68, 0.68)
      : 0;
    this.rearSlipAngle = lerp(this.rearSlipAngle, targetRearSlipAngle, clamp(dt * 12.0, 0, 1));

    // Brief opposite handlebar countersteer impulse on turn-in + automatic countersteer alignment into rear-wheel slides
    const turnInCounter = clamp(-this._rollVel * 0.085, -0.18, 0.18);
    const slideCounter = clamp(this.rearSlipAngle * 0.65, -0.28, 0.28);
    const rawCounterSteerBar = clamp(turnInCounter + slideCounter, -0.35, 0.35);
    this.counterSteerBar = lerp(this.counterSteerBar, rawCounterSteerBar, clamp(dt * 18.0, 0, 1));
    this._steerImpulse = this.counterSteerBar;
    const targetSteerAngle = clamp(this.roll * 0.45 + input.steer * 0.14 * (1 - speedFactor * 0.65) + this.counterSteerBar + wobbleSteerOsc, -0.52, 0.52);
    this.steerAngle = lerp(this.steerAngle, targetSteerAngle, clamp(dt * 20, 0, 1));

    // Recompute forward/left speeds after yaw rotation (arcade-realistic lateral tire grip coupled to friction circle)
    if (this.isGrounded) {
      // Kill lateral slip proportionally to grip & friction-circle remaining budget; drifting/rear-lock drops lateral grip damping
      const overspeedPushMult = isFlatOverspeed ? lerp(0.58, 1.0, flatWashoutMult) : 1.0;
      const rearLockGripMult = rearCuttyActive ? lerp(1.0, 0.48, this.rearLock01) : 1.0;
      const gripMult = (isDrifting ? DRIFT_GRIP_MULT : 1.0) * rearLockGripMult * lerp(0.58, 1.0, rearLatBudget) * overspeedPushMult;
      const lateralGripDamp = clamp(1 - effectiveGrip * 9.5 * gripMult * dt, 0, 1);
      vRight *= lateralGripDamp;

      // Off-camber lateral gravitational pull (Math.sin(offCamberRad) * 9.81 * 0.58)
      if (this.onOffCamber) {
        const offCamberPull = Math.sin(this.offCamberRad) * 9.81 * 0.58;
        vRight += offCamberPull * dt;
      }

      // Wet roots: slight lateral wheel deflection along the root + suspension micro-impulse from rootBump
      if (this.onWetRoot) {
        const rootSlipDir = Math.sin(this.yaw - surf.wetRootAngleRad);
        const rootLatPush = rootSlipDir * (1.8 + this.wetRootSlip * 2.6) * (0.4 + 0.6 * clamp(absSpd / 10.0, 0, 1));
        vRight += rootLatPush * dt;
        if (surf.rootBump > 0.05) {
          this._forkVel += surf.rootBump * 2.8 * dt * 15.0;
          this._rearVel += surf.rootBump * 2.1 * dt * 15.0;
        }
      }

      // Realistic wall-ride: if speed drops below 10.0 m/s, gravity gently pulls rider down off the wall
      if (surf.surface === 'wallride' && speedHoriz < WALLRIDE_MIN_SPEED_MS) {
        const deficit01 = clamp((WALLRIDE_MIN_SPEED_MS - speedHoriz) / WALLRIDE_MIN_SPEED_MS, 0, 1);
        const wallDownDir = Math.abs(rightDotN) > 0.02 ? Math.sign(rightDotN) : -Math.sign(surf.bankAngle || 0);
        if (wallDownDir !== 0) {
          vRight += wallDownDir * (3.6 * deficit01 + 0.9) * dt;
        }
      }

      // Slight lateral slip jitter during heavy rock braking
      if (isHeavyRockBrake) {
        vRight += Math.sin(this._chatterPhase * 4.3) * 1.1 * input.brake * dt;
      }

      // Preserve cornering momentum smoothly (skip during drift/rear lock so lateral slip scrubs speed naturally)
      if (!isDrifting && !rearCuttyActive) {
        const momentumRate = effectiveGrip * 5.0;
        vForward = lerp(vForward, Math.sign(vForward || 1) * Math.max(Math.abs(vForward), speedHoriz * 0.92), clamp(momentumRate * dt, 0, 1));
      }
    }

    // Track drift/lateral slip state for audio & VFX layers
    this._lastVRight = this.isGrounded ? vRight : 0;
    this._isDrifting = this.isGrounded && (isDrifting || rearCuttyActive || Math.abs(vRight) > 2.2);

    // -----------------------------------------------------------------
    // 2. Slope Gravity, Tactical Sprint Stamina, Pedaling, Drag & Brakes
    // -----------------------------------------------------------------
    // Terrain slope along bike forward vector: dot(normal, forward)
    const fDotN = fx * surf.nx + fz * surf.nz;
    const nyClamped = Math.max(0.25, surf.ny);
    const slopeSin = clamp(fDotN / Math.hypot(fDotN, nyClamped), -0.85, 0.85);
    // Negative on descents (e.g. -18 for an 18% downhill grade)
    const gradePct = clamp(-slopeSin * 100, -100, 100);
    this.gradePct = gradePct;

    // Sharp front-brake OTB risk on steep descent with heavy fork dive
    if (this.isGrounded && this.brakeFront > 0.85 && slopeSin > 0.26 && this.brakeDive > 0.72 && absSpd > 8.5) {
      this._frontOtbTimer += dt;
      if (this._frontOtbTimer >= 0.28 && this.crashTimer <= 0) {
        this._beginCrash(-absSpd * 0.85, 'ВЫЛЕТ ЧЕРЕЗ РУЛЬ', -fx, -fz);
        return;
      }
    } else {
      this._frontOtbTimer = Math.max(0, this._frontOtbTimer - dt * 2.5);
    }

    let fwdAccel = 0;
    const isManualPullEarly =
      this.isGrounded &&
      input.manual > 0.5 &&
      absSpd > 4.5 &&
      !isDrifting &&
      this._manualStumbleTimer <= 0;
    const activelyPedaling = this.isGrounded && input.pedal > 0.1 && input.brake < 0.15 && !isDrifting && !isManualPullEarly;
    this._isPedaling = this.isGrounded && input.pedal > 0.05 && input.brake < 0.15 && !isDrifting && !isManualPullEarly;

    // Natural leg fatigue / stamina: sprints drain fastest, active pumping costs modest effort, coasting recovers briskly
    if (activelyPedaling) {
      this.stamina01 = clamp(this.stamina01 - STAMINA_DRAIN_PER_SEC * dt, 0, 1);
    } else if (this.isGrounded && input.pumpHold > 0.1 && this._pumpZoneQuality >= 0.35) {
      this.stamina01 = clamp(this.stamina01 - STAMINA_PUMP_DRAIN_PER_SEC * dt, 0, 1);
    } else {
      this.stamina01 = clamp(this.stamina01 + STAMINA_RECOVER_PER_SEC * dt, 0, 1);
    }

    if (this.isGrounded) {
      // A-Line risk-reward: clean riding gets +10% drive / lower rolling drag; heavy braking/mistakes punish suspension & Flow
      const aLineClean = this.onALine && this.brakeFront < 0.45 && this.brakeRear < 0.55 && this.frontWashout01 < 0.3 && absSpd > 6.5;
      if (this.onALine && !aLineClean && (this.brakeFront > 0.65 || this.brakeRear > 0.7)) {
        this._forkVel += 1.6 * dt * 10.0;
        this.flowDecay = Math.max(0, this.flowDecay - dt * 0.45);
      }

      // Gravity along slope (accelerates downhill when fDotN > 0)
      fwdAccel += GRAVITY_SLOPE * slopeSin * (aLineClean ? 1.08 : 1.0);

      // Pedaling force scaled smoothly down to 0.22x when exhausted (gated off during manual so W modulates balance without double-dipping)
      const staminaMult = lerp(STAMINA_EXHAUSTED_PEDAL_MULT, 1.0, this.stamina01);
      const pedalPower = 6.8 * Math.max(0, 1 - absSpd / MAX_PEDAL_SPEED_MS) * staminaMult * (aLineClean ? 1.10 : 1.0);
      fwdAccel += (isDrifting || isManualPullEarly ? 0 : input.pedal) * pedalPower;

      // Rolling resistance + aero drag + honest tape-boundary brush drag
      const aeroDrag = 0.0062 * vForward * Math.abs(vForward);
      const isPastTape = this.offTrack && surf.distFromCenter > (surf.halfWidth + TAPE_BOUNDARY_MARGIN_M);
      const offTrackDrag = this.offTrack ? (1.8 + (isPastTape ? TAPE_EXTRA_DRAG : 0)) * Math.sign(vForward) : 0;
      const isManualActive = isManualPullEarly && this._manualStumbleTimer <= 0;
      const manualDragMult = isManualActive && !this.offTrack
        ? (sProps.chatter > 0.2 ? MANUAL_CHATTER_DRAG_MULT : 0.78)
        : 1.0;
      const aLineDragMult = aLineClean ? 0.86 : 1.0;
      const isRoughSurface = surf.surface === 'rock' || surf.surface === 'rock_garden' || surf.featureKind === 'rock_garden' || surf.surface === 'root';
      const roughPumpMult = input.pumpHold > 0.1 ? 0.40 : 1.0;
      const roughHighSpdDrag = (isRoughSurface && absSpd > 8.0)
        ? 0.045 * (absSpd - 8.0) * roughPumpMult * Math.sign(vForward)
        : 0;
      const rollDrag = sProps.drag * vForward * 1.9 * manualDragMult * aLineDragMult * (isRoughSurface ? roughPumpMult : 1.0) + roughHighSpdDrag + offTrackDrag;
      fwdAccel -= (aeroDrag + rollDrag);

      // Rock surface reduces max brake decel by 28%
      const rockBrakeMult = sProps.grip <= 0.85 ? 0.72 : 1.0;

      // Punchy 4-piston hydraulic brakes (~68% front / ~36% rear split)
      if (isDrifting) {
        // Rear-wheel lock / cuttie bias (only when Shift drift or sustained hard brake+steer committed)
        const driftBrakeEffort = Math.max(input.brake, 0.35);
        let driftDecel = MAX_BRAKE_DECEL * 0.45 * driftBrakeEffort * Math.min(1.1, sProps.grip) * rockBrakeMult;
        // Over-cooked drift risk: extreme slide speed or prolonged drift scrubs extra speed
        if (Math.abs(vRight) > DRIFT_OVERCOOK_LAT_VEL || this._driftTimer > DRIFT_OVERCOOK_DURATION_SEC) {
          driftDecel += DRIFT_OVERCOOK_EXTRA_SCRUB;
          vRight *= Math.max(0, 1 - 1.8 * dt);
        }
        if (Math.abs(vForward) > 0.05) {
          fwdAccel -= Math.sign(vForward) * driftDecel;
        } else {
          vForward = 0;
        }
      } else {
        const frontDecel = MAX_BRAKE_DECEL * 0.68 * this.brakeFront * Math.min(1.1, sProps.grip) * rockBrakeMult * wetRootGripMult;
        const rearDecel = MAX_BRAKE_DECEL * 0.36 * this.brakeRear * Math.min(1.1, sProps.grip) * rockBrakeMult * wetRootGripMult * (rearCuttyActive ? 0.78 : 1.0);
        const totalBrakeDecel = frontDecel + rearDecel;
        if (totalBrakeDecel > 0.05) {
          if (Math.abs(vForward) > 0.05) {
            fwdAccel -= Math.sign(vForward) * totalBrakeDecel;
          } else {
            vForward = 0;
          }
        }
      }

      // Clamp very small speeds when braking to avoid jitter
      const prevSign = Math.sign(vForward);
      vForward += fwdAccel * dt;
      if ((input.brake > 0.2 || isDrifting || rearCuttyActive) && prevSign !== 0 && Math.sign(vForward) !== prevSign) {
        vForward = 0;
      }
      // Top speed cap (safety)
      vForward = clamp(vForward, -8.0, 38.0);

      // Recombine horizontal velocity
      this.vx = fx * vForward + rx * vRight;
      this.vz = fz * vForward + rz * vRight;
      const horizSpd = Math.hypot(this.vx, this.vz);
      if (horizSpd > 38.0) {
        const hScale = 38.0 / horizSpd;
        this.vx *= hScale;
        this.vz *= hScale;
      }
    } else {
      // Airborne: subtle aero drag only, brakes lightly spin down wheels
      this.brakeFront = inBrakeFront;
      this.brakeRear = inBrakeRear;
      const airDrag = 0.0045;
      this.vx *= Math.max(0, 1 - airDrag * dt * 10);
      this.vz *= Math.max(0, 1 - airDrag * dt * 10);
    }

    // -----------------------------------------------------------------
    // 3. Dedicated Pump (input.pumpHold) vs Pure Bunny-Hop (input.pump)
    // -----------------------------------------------------------------
    const isPumpHolding = input.pumpHold > 0.1;
    const isHopHolding = input.pump > 0.5;
    const releasedPump = !isPumpHolding && this._wasPumpHolding;
    const releasedPumpCharge = releasedPump ? this._pumpCompression : 0;
    const releasedPumpWasOverheld = releasedPump && this._pumpOverheld;
    this._pumpActive = isPumpHolding && this.isGrounded;

    // Dedicated Pump (C / Ctrl): compresses rider & suspension 0 -> 1 over 0.28s
    // Overholding > 0.85s enters 'overheld' phase (scrubs takeoff lip instead of giving free boost)
    if (isPumpHolding) {
      if (this.isGrounded) {
        this._pumpHoldDuration += dt;
        this._pumpCompression = clamp(this._pumpCompression + dt / PUMP_COMPRESS_TIME, 0, 1);
        if (this._pumpHoldDuration > 0.85) {
          this._pumpOverheld = true;
          this.pumpPhase = 'overheld';
          this.pumpTimingScore = Math.max(0, this.pumpTimingScore - dt * 1.8);
        } else if (this._pumpZoneQuality >= 0.35) {
          this.pumpPhase = 'compress';
          this.pumpTimingScore = clamp(this._pumpCompression * 0.85, 0, 0.85);
        }
      }
    } else if (!releasedPump) {
      this._pumpHoldDuration = 0;
      this._pumpOverheld = false;
      this._pumpCompression = Math.max(0, this._pumpCompression - dt * 4.5);
      if (this._pumpReleasePhaseTimer <= 0) {
        this.pumpPhase = 'idle';
      }
    }
    this._wasPumpHolding = isPumpHolding;

    // Pure Bunny-Hop (Space): short preload + crisp vertical pop on release (zero free horizontal boost)
    if (isHopHolding) {
      if (this.isGrounded) {
        this._preload = clamp(this._preload + dt / PRELOAD_TIME, 0, 1);
      }
    } else if (this._wasPumping && this.isGrounded && this._jumpCooldown <= 0) {
      const popVy = 3.2 + 2.4 * this._preload;
      this.vy = Math.max(this.vy, 0) + popVy;
      this.isGrounded = false;
      this._launchSnapGraceSec = 0.08;
      this._launchedFromFeature = false; // flat-ground bunny-hop NEVER grants feature landing speed boost
      this._jumpCooldown = 0.18;
      this._preload = 0;
      this._peakAirWhip = 0;
      this._maxAirWhipAbs = 0;
      this.airWhipPeak = 0;
      this._airPeakHeightAboveGround = 0;
      this._scrubArmTimer = 0;
      this._scrubbedTakeoff = false;
    } else if (!isHopHolding) {
      this._preload = Math.max(0, this._preload - dt * 4.5);
    }
    this._wasPumping = isHopHolding;

    // -----------------------------------------------------------------
    // 4. Integrate Position & Ground/Air Transitions
    // -----------------------------------------------------------------
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // Colliders / Solid Obstacles — glancing deflection vs. hard crash
    if (this.track && typeof this.track.getNearbyObstacles === 'function') {
      this._resolveNearbyObstacles();
    } else {
      this._resolveColliders();
    }
    if (this.crashTimer > 0 || this._crashRestartReady) {
      return;
    }

    const newSurf = this._querySurfaceInto(this.x, this.z, this._surfCenter);
    const groundY = newSurf.y;
    const groundDelta = groundY - this._prevGroundY;
    const groundSlopeVel = groundDelta / dt;
    this._prevGroundY = groundY;

    // Two-wheel ground contact sampling (~1.28m wheelbase, zero-GC scratch buffers)
    const frontX = this.x + fx * HALF_WHEELBASE;
    const frontZ = this.z + fz * HALF_WHEELBASE;
    const rearX = this.x - fx * HALF_WHEELBASE;
    const rearZ = this.z - fz * HALF_WHEELBASE;
    const frontSurf = this._querySurfaceInto(frontX, frontZ, this._surfFront);
    const rearSurf = this._querySurfaceInto(rearX, rearZ, this._surfRear);

    const frontDeltaY = frontSurf.y - this._prevFrontGroundY;
    const rearDeltaY = rearSurf.y - this._prevRearGroundY;
    this._prevFrontGroundY = frontSurf.y;
    this._prevRearGroundY = rearSurf.y;
    const frontDeltaRate = clamp(frontDeltaY / dt, -18, 18);
    const rearDeltaRate = clamp(rearDeltaY / dt, -18, 18);

    // Genuine dual-wheel ground height accounting for suspension compression + center crest protection
    const frontSuspOffset = (this.forkCompression - 0.16) * SUSP_TRAVEL_M * 0.45;
    const rearSuspOffset = (this.rearCompression - 0.16) * SUSP_TRAVEL_M * 0.45;
    const frontWheelGroundY = frontSurf.y - frontSuspOffset;
    const rearWheelGroundY = rearSurf.y - rearSuspOffset;
    const wheelBaseMidY = 0.5 * (frontWheelGroundY + rearWheelGroundY);
    const dualWheelGroundY = Math.max(wheelBaseMidY, groundY - 0.04);
    const dualGroundSlopeVel = (dualWheelGroundY - this._prevDualGroundY) / dt;
    this._prevDualGroundY = dualWheelGroundY;

    // Terrain pitch derived directly from front/rear wheel contact heights
    const newFDotN = fx * newSurf.nx + fz * newSurf.nz;
    const newNy = Math.max(0.25, newSurf.ny);
    const newGroundPitch = Math.atan2(frontSurf.y - rearSurf.y, WHEELBASE);
    const newSlopeSin = clamp(newFDotN / Math.hypot(newFDotN, newNy), -0.85, 0.85);

    // Rider weight shift (manual): ONLY triggers on explicit input.manual (KeyQ), never on braking
    this._manualStumbleTimer = Math.max(0, this._manualStumbleTimer - dt);
    this._manualChainCooldownTimer = Math.max(0, this._manualChainCooldownTimer - dt);
    const isManualPull =
      this.isGrounded &&
      input.manual > 0.5 &&
      Math.hypot(this.vx, this.vz) > 4.5 &&
      !isDrifting &&
      this._manualStumbleTimer <= 0;
    const targetManualBias = this.isGrounded
      ? (this.brakeFront * 0.45 - (isManualPull ? 0.56 : 0) - (activelyPedaling && !isManualPull ? 0.16 * input.pedal : 0))
      : 0;
    this._manualBias = lerp(this._manualBias, targetManualBias, clamp(dt * 10.0, 0, 1));

    // Active manual balance window & Flow payoff:
    // Holding KeyQ builds pitch instability (~2.38s on smooth flat, faster on chatter/steep slopes/climbs).
    // W/ArrowUp (input.throttle > 0.2) gently pulls weight back toward the sweet spot; S/ArrowDown (input.brake > 0.2) pushes faster toward loop-out.
    let manualLoopedOut = false;
    if (isManualPull) {
      const chatterInstability = sProps.chatter * 0.55;
      const steepInstability = Math.max(0, Math.abs(newSlopeSin) - 0.12) * 1.4;
      const steepClimbInstability = Math.max(0, -newSlopeSin - 0.04) * 2.1;
      const balanceRate = MANUAL_BALANCE_GAIN_RATE * (1.0 + chatterInstability + steepInstability + steepClimbInstability);
      const brakePush = input.brake > 0.2 ? MANUAL_BALANCE_GAIN_RATE * 1.15 * input.brake : 0;
      const throttlePull = input.throttle > 0.2 ? MANUAL_BALANCE_RECOVER_RATE * 0.42 * input.throttle : 0;
      this._manualBalance = clamp(this._manualBalance + (balanceRate + brakePush - throttlePull) * dt, 0, MANUAL_BALANCE_LIMIT);

      if (this._manualBalance >= MANUAL_BALANCE_LIMIT) {
        // Loop-out / nose-drop stumble: scrub speed, drop Flow combo, brief manual lockout
        manualLoopedOut = true;
        this._manualStumbleTimer = MANUAL_STUMBLE_DURATION_SEC;
        this._manualBalance = 0;
        this._manualHoldTimer = 0;
        this._manualFlowTickTimer = 0;
        this._manualChainCount = 0;
        this._manualChainCooldownTimer = 0;
        this.vx *= MANUAL_LOOPOUT_SPEED_KEEP;
        this.vz *= MANUAL_LOOPOUT_SPEED_KEEP;
        this.flowMultiplier = FLOW_MULTIPLIER_MIN;
        this.flowDecay = 0;
        this._forkVel += 4.2;
        this.hitImpact = Math.max(this.hitImpact, 0.34);
        this._triggerCallout('LOOPED OUT!', 1.25);
      } else if (!this.offTrack) {
        this._manualHoldTimer += dt;
        this._manualFlowTickTimer += dt;
        if (this._manualFlowTickTimer >= MANUAL_FLOW_TICK_SEC) {
          this._manualFlowTickTimer -= MANUAL_FLOW_TICK_SEC;
          const chainBonus = Math.min(this._manualChainCount, 3) * 20;
          this._awardFlow(FLOW_POINTS.manual + chainBonus, true);
          this._triggerCallout(this._manualChainCount > 0 ? `MANUAL x${this._manualChainCount + 1}!` : 'MANUAL!', 1.0);
        }
      } else {
        this._manualHoldTimer = 0;
        this._manualFlowTickTimer = 0;
      }
    } else {
      this._manualBalance = Math.max(0, this._manualBalance - MANUAL_BALANCE_RECOVER_RATE * dt);
      if (this._wasManualPull && this._manualHoldTimer >= MANUAL_CHAIN_MIN_HOLD_SEC && this._manualChainCooldownTimer <= 0 && !this.offTrack) {
        this._manualChainCount = Math.min(this._manualChainCount + 1, 5);
        this._manualChainCooldownTimer = MANUAL_CHAIN_COOLDOWN_SEC;
        this.flowDecay = Math.max(this.flowDecay, 0.85);
      }
      this._manualHoldTimer = 0;
      this._manualFlowTickTimer = 0;
    }
    this._wasManualPull = isManualPull && !manualLoopedOut && !this.offTrack;

    // -----------------------------------------------------------------
    // Pump Zone Quality, Continuous Pump Thrust & Release Pump-Snap Boost
    // -----------------------------------------------------------------
    const avgSuspComp = 0.5 * (this.forkCompression + this.rearCompression);
    const absNewBank = Math.abs(newSurf.bankAngle);
    const slopePumpQ = newSlopeSin > 0.05
      ? clamp(0.65 + (newSlopeSin - 0.05) * 2.2, 0.65, 1.0)
      : clamp(0.15 + Math.max(0, newSlopeSin) * 3.0, 0.15, 0.35);
    const compPumpQ = avgSuspComp > 0.22 ? clamp(0.65 + (avgSuspComp - 0.22) * 0.9, 0.65, 1.0) : 0;
    const bermPumpQ = absNewBank > 0.08 ? clamp(0.65 + (absNewBank - 0.08) * 1.4, 0.65, 1.0) : 0;
    this._pumpZoneQuality = this.isGrounded ? clamp(Math.max(slopePumpQ, compPumpQ, bermPumpQ), 0.15, 1.0) : 0;

    // Smooth speed taper: full pump drive up to 13.5 m/s (~48.6 km/h), tapering smoothly to 0.0 by 22.2 m/s (~80 km/h)
    const curPumpSpd = Math.hypot(this.vx, this.vz);
    const pumpTaperT = clamp((curPumpSpd - 13.5) / 8.7, 0, 1);
    const pumpSpeedTaper = 1.0 - pumpTaperT * pumpTaperT * (3 - 2 * pumpTaperT);

    // Active continuous pump thrust (rebalanced +1.8..+3.4 m/s² scaled by speed taper & leg fatigue)
    if (isPumpHolding && this.isGrounded && this._pumpZoneQuality >= 0.35) {
      const q01 = clamp((this._pumpZoneQuality - 0.35) / 0.65, 0, 1);
      const fatigueMult = lerp(0.75, 1.0, this.stamina01);
      const pumpAccel = clamp(0.35 + 0.65 * this._pumpCompression, 0, 1) * lerp(1.8, 3.4, q01) * pumpSpeedTaper * fatigueMult;

      if (pumpAccel > 0.05) {
        this.vx += fx * pumpAccel * dt;
        this.vz += fz * pumpAccel * dt;
        const spd = Math.hypot(this.vx, this.vz);
        if (spd > MAX_SPEED_MS) {
          const s = MAX_SPEED_MS / spd;
          this.vx *= s;
          this.vz *= s;
        }
      }
      if (this._pumpBoostCooldown <= 0) {
        this._pumpBoostCooldown = PUMP_CALLOUT_COOLDOWN_SEC;
        this._awardFlow(FLOW_POINTS.pump, true);
      }
    }

    // Release Pump-Snap Boost: +0.9..+2.0 m/s (+3..+7 km/h) at mid speeds, tapering smoothly to 0 at ~80 km/h
    // Overheld pump (>0.85s) forfeits free release boost!
    if (releasedPump) {
      if (releasedPumpWasOverheld) {
        this._analyticsPumpAttempts += 1;
        this.pumpPhase = 'overheld';
        this.pumpTimingScore = 0;
        this._pumpReleasePhaseTimer = 0.22;
        this._pumpCompression = 0;
        this._pumpHoldDuration = 0;
        this._pumpOverheld = false;
      } else if (this.isGrounded && releasedPumpCharge >= 0.38 && this._pumpZoneQuality >= 0.35 && this._pumpReleaseCooldown <= 0) {
        const q01 = clamp((this._pumpZoneQuality - 0.35) / 0.65, 0, 1);
        const charge01 = clamp((releasedPumpCharge - 0.38) / 0.62, 0, 1);
        const timing01 = clamp(charge01 * 0.55 + q01 * 0.45, 0, 1);
        const fatigueMult = lerp(0.75, 1.0, this.stamina01);
        const boostMs = lerp(0.9, 2.0, timing01) * pumpSpeedTaper * fatigueMult;
        this.stamina01 = clamp(this.stamina01 - 0.07, 0, 1);
        this.pumpPhase = 'release';
        this.pumpTimingScore = lerp(0.70, 1.0, timing01);
        this._analyticsPumpAttempts += 1;
        this._analyticsPerfectPumps += 1;
        this._pumpReleasePhaseTimer = 0.45;
        if (boostMs > 0.01) {
          this.vx += fx * boostMs;
          this.vz += fz * boostMs;
          const boostedSpd = Math.hypot(this.vx, this.vz);
          if (boostedSpd > MAX_SPEED_MS) {
            const s = MAX_SPEED_MS / boostedSpd;
            this.vx *= s;
            this.vz *= s;
          }
        }
        const gainKmh = Math.round(boostMs * 3.6);
        this._pumpReleaseCooldown = PUMP_RELEASE_COOLDOWN_SEC;
        this._pumpBoostEvent = { gainKmh, seq: ++this._pumpBoostSeq };
        this._awardFlow(FLOW_POINTS.pump, true);
        if (gainKmh >= 2) {
          this._triggerCallout(
            absNewBank > 0.08 ? `ПАМП В КОНТРУКЛОН +${gainKmh} КМ/Ч!` : `ПАМП +${gainKmh} КМ/Ч!`,
            1.45,
            '#38f59a'
          );
        } else {
          this._triggerCallout('ПАМП • ХОД!', 1.25, '#38f59a');
        }
        this.hitImpact = Math.max(this.hitImpact, 0.18);
        this._forkVel -= 2.4;
        this._rearVel -= 2.8;
        this._pumpCompression = 0;
        this._pumpHoldDuration = 0;
        this._pumpOverheld = false;
      } else if (this.isGrounded && releasedPumpCharge >= 0.68 && this._pumpZoneQuality < 0.35 && this._pumpReleaseCooldown <= 0) {
        // Small micro-push on dead flat + subtle learning hint on the first 2 attempts
        const microBoostMs = 3.0 / 3.6;
        this.vx += fx * microBoostMs;
        this.vz += fz * microBoostMs;
        this._pumpReleaseCooldown = PUMP_RELEASE_COOLDOWN_SEC;
        this.pumpPhase = 'idle';
        this.pumpTimingScore = 0.25;
        this._analyticsPumpAttempts += 1;
        if (this._pumpFlatHintCount < 2) {
          this._pumpFlatHintCount += 1;
          this._triggerCallout('ПАМП НА СКЛОНЕ!', 1.35, '#ffd166');
        }
        this._pumpCompression = 0;
        this._pumpHoldDuration = 0;
        this._pumpOverheld = false;
      } else {
        this._pumpCompression = Math.max(0, releasedPumpCharge - dt * 4.5);
        this._pumpHoldDuration = 0;
        this._pumpOverheld = false;
        this.pumpPhase = 'idle';
      }
    }

    if (this.isGrounded) {
      // Wooden Drop drops cleanly with no upward kicker boost (configurable via track.manifest.dropZone / track.dropZone)
      const dz = this._getDropZone();
      const isWoodenDrop = newSurf.featureKind === 'drop' || (newSurf.surface === 'wood' && this.z >= dz.zMin && this.z <= dz.zMax);

      // Bridge false-kicker fix: skip kicker launch on North-Shore bridge deck + 2.5m approach/exit margin
      const bz = this._getBridgeZone();
      const bzCenter = Number.isFinite(bz.zCenter) ? bz.zCenter : 0.5 * (bz.zMin + bz.zMax);
      const bzHalfDeck = Math.max(0, 0.5 * (bz.zMax - bz.zMin));
      const bzSuppressHalf = bzHalfDeck + 2.5;
      const isBridge = newSurf.featureKind === 'bridge' || (this.z >= bzCenter - bzSuppressHalf && this.z <= bzCenter + bzSuppressHalf);

      const speedXZ = Math.hypot(this.vx, this.vz);

      // True upward ramp slope along bike heading from the surface normal (positive = climbing ramp)
      const surfRampPitch = Math.atan2(-newFDotN, newNy);
      const currentRampPitch = Math.max(surfRampPitch, newGroundPitch);

      const onKickerNow =
        !isWoodenDrop &&
        !isBridge &&
        (newSurf.featureKind === 'kicker' ||
          (!newSurf.featureKind && newSurf.surface === 'wood' && currentRampPitch > 0.08));
      const prevWasOnKicker = this._wasOnKicker;
      const prevWasOnDrop = this._wasOnDrop;

      // Track peak positive lip pitch while riding up a kicker or steep ramp so exit frame never loses launch angle
      if (onKickerNow) {
        this._wasOnKicker = true;
        this._kickerExitTimer = 0.08;
        if (currentRampPitch > this._peakLipPitch) {
          this._peakLipPitch = Math.min(currentRampPitch, 0.55);
        }
      } else if (!isBridge && !isWoodenDrop && currentRampPitch > 0.08 && speedXZ > 7.0) {
        this._kickerExitTimer = 0.06;
        if (currentRampPitch > this._peakLipPitch) {
          this._peakLipPitch = Math.min(currentRampPitch, 0.55);
        }
      } else if (this._kickerExitTimer > 0) {
        this._kickerExitTimer = Math.max(0, this._kickerExitTimer - dt);
        if (this._kickerExitTimer <= 0) {
          this._wasOnKicker = false;
          this._peakLipPitch = 0;
        }
      }
      this._wasOnDrop = isWoodenDrop;

      // Detect crisp takeoff triggers:
      // 1) Exiting a kicker lip onto air/downslope
      const exitedKicker = prevWasOnKicker && !onKickerNow && speedXZ > 4.0;
      // 2) Front wheel dropping off a kicker lip while center is still on deck
      const kickerLipDrop = onKickerNow && speedXZ > 4.0 && (groundDelta < -0.12 || newGroundPitch < this._prevGroundPitch - 0.06);
      // 3) Exiting or dropping off a wooden drop deck
      const exitedDrop = (prevWasOnDrop && !isWoodenDrop && speedXZ > 3.5) || (isWoodenDrop && groundDelta < -0.12 && speedXZ > 3.5);
      // 4) Cresting any steep positive ramp pitch > 0.08
      const steepRampCrest = !isBridge && !isWoodenDrop && this._peakLipPitch > 0.08 && speedXZ > 7.0 && (groundDelta < -0.12 || newGroundPitch < this._prevGroundPitch - 0.05);
      // 5) Sudden terrain drop (groundY_now < prevGroundY - 0.12)
      const sharpTerrainDrop = !isBridge && groundDelta < -0.12 && speedXZ > 5.0;
      // 6) Classic drop-height fallback measured from dual-wheel contact plane
      const stickinessDrop = 0.18 + Math.min(0.14, speedXZ * 0.006);
      const launchDropHeight = this.y - dualWheelGroundY;
      const slopeDropFasterThanGravity = launchDropHeight > stickinessDrop;

      const shouldLaunch =
        this._jumpCooldown <= 0 &&
        (exitedKicker || kickerLipDrop || exitedDrop || steepRampCrest || sharpTerrainDrop || slopeDropFasterThanGravity);

      if (shouldLaunch) {
        const isKickerLaunch = !isWoodenDrop && !exitedDrop && (exitedKicker || kickerLipDrop || steepRampCrest);
        // Natural ramp launch angle derived strictly from actual slope / wheelbase pitch (no artificial floor)
        const lipPitch = clamp(
          isKickerLaunch ? Math.max(this._peakLipPitch, this._prevGroundPitch, 0) : Math.max(0, this._prevGroundPitch),
          0,
          0.55
        );
        const hopImpulse = (isHopHolding || this._preload > 0.12)
          ? KICKER_HOP_IMPULSE_VY * (0.55 + 0.45 * this._preload)
          : 0;
        // Subtle natural suspension rebound off a real upward ramp transition (zero synthetic springboard floor)
        const suspReboundVy = (isKickerLaunch && lipPitch > 0.06)
          ? clamp(0.5 * (this.forkCompression + this.rearCompression) * 1.15, 0, 1.1)
          : 0;

        this.isGrounded = false;
        this._launchSnapGraceSec = LAUNCH_SNAP_GRACE_SEC; // 0.20s — ground snapping completely disabled!
        this._launchedFromFeature = Boolean(isKickerLaunch || isWoodenDrop || exitedDrop || launchDropHeight > 0.25);
        this._airPeakHeightAboveGround = Math.max(0, launchDropHeight);

        if (isWoodenDrop || exitedDrop) {
          this.vy = Math.max(this.vy, hopImpulse);
        } else {
          const tangentVy = speedXZ * Math.tan(lipPitch);
          let launchVy = tangentVy + suspReboundVy + hopImpulse;
          if (isKickerLaunch && (isPumpHolding || this._pumpOverheld)) {
            const absorb01 = this._pumpOverheld ? 1.0 : clamp(this._pumpCompression, 0, 1);
            const launchMult = lerp(0.80, 0.65, absorb01);
            launchVy *= launchMult;
            this.pumpPhase = 'overheld';
            this.pumpTimingScore = 0;
            this._pumpOverheld = false;
            this._pumpHoldDuration = 0;
          }
          this.vy = Math.max(this.vy, launchVy);
        }
        this._jumpCooldown = 0.18;
        this._wasOnKicker = false;
        this._wasOnDrop = false;
        this._kickerExitTimer = 0;
        this._peakLipPitch = 0;
        this._preload = 0;
        this._peakAirWhip = 0;
        this._maxAirWhipAbs = 0;
        this.airWhipPeak = 0;
        this._scrubbedTakeoff = false;
        this._scrubArmTimer = this._launchedFromFeature ? SCRUB_ARM_WINDOW_SEC : 0;

        // Pre-lip / takeoff Pro Scrub: holding Shift (drift > 0.35) + steer on launch cuts vy by ~32% and carries speed forward
        if (
          this._launchedFromFeature &&
          input.drift > 0.35 &&
          Math.abs(input.steer) > 0.20 &&
          this.vy > SCRUB_VY_MIN
        ) {
          this.vy *= SCRUB_VY_CUT;
          this.vx += fx * SCRUB_SPEED_CARRY;
          this.vz += fz * SCRUB_SPEED_CARRY;
          const spdScrub = Math.hypot(this.vx, this.vz);
          if (spdScrub > MAX_SPEED_MS) {
            const s = MAX_SPEED_MS / spdScrub;
            this.vx *= s;
            this.vz *= s;
          }
          this.airRoll = clamp(-Math.sign(input.steer) * 0.56, -MAX_AIR_ROLL, MAX_AIR_ROLL);
          this.scrubActive = true;
          this.scrubIntensity = clamp(Math.abs(this.airRoll) / MAX_AIR_ROLL, 0, 1);
          this._scrubbedTakeoff = true;
          this._scrubArmTimer = 0;
          this._awardFlow(FLOW_POINTS.scrub, true);
          this._triggerCallout('СКРАБ!', 1.5);
        }
      } else {
        this.y = dualWheelGroundY;
        this.vy = clamp(dualGroundSlopeVel, -20, 20);
        this.airtime = 0;
        // Chassis pitch driven naturally by front/rear wheel heights + suspension compression delta + manual attitude
        const suspPitchDelta = (this.rearCompression - this.forkCompression) * 0.18;
        const manualPitchLift = isManualPull
          ? lerp(0.10, 0.32, clamp(this._manualBalance, 0, 1)) * clamp(this._manualHoldTimer / 0.18, 0, 1)
          : (this._manualStumbleTimer > 0 ? -0.14 * (this._manualStumbleTimer / MANUAL_STUMBLE_DURATION_SEC) : 0);
        const targetPitch = newGroundPitch + suspPitchDelta + manualPitchLift;
        this.pitch = lerp(this.pitch, targetPitch, clamp(dt * 16, 0, 1));
        this.slopePitchTarget = clamp(newGroundPitch, -MAX_AIR_PITCH, MAX_AIR_PITCH);
        this.pitchError = this.pitch - this.slopePitchTarget;
        this.pitchMatch01 = clamp(1 - Math.abs(this.pitchError) / 0.42, 0, 1);
      }
    } else {
      // Airborne ballistic gravity integration (floaty, controllable Descenders-style jump arc)
      this.airtime += dt;
      this.totalAirtimeSec += dt;
      this._analyticsAirTimeTotalSec += dt;
      if (this.airtime > this._analyticsMaxAirTimeSec) {
        this._analyticsMaxAirTimeSec = this.airtime;
      }
      this.vy -= GRAVITY_AIR * dt;
      this.y += this.vy * dt;
      const heightAboveGround = this.y - dualWheelGroundY;
      if (heightAboveGround > this._airPeakHeightAboveGround) {
        this._airPeakHeightAboveGround = heightAboveGround;
      }

      // Takeoff air-pitch grace deadzone (0.14s): suppress W/S right off jump lip to prevent accidental nose-dives
      const pitchInput = this.airtime >= AIR_PITCH_GRACE_SEC ? (input.pedal - input.brake) : 0;
      if (Math.abs(pitchInput) > 0.05) {
        this.pitch = clamp(this.pitch - pitchInput * AIR_PITCH_RATE * dt, -MAX_AIR_PITCH, MAX_AIR_PITCH);
      } else {
        // Gentle mid-air pitch leveling when in grace deadzone or when no pitch input is held
        this.pitch = lerp(this.pitch, clamp(this.vy * 0.045, -0.45, 0.45), clamp(dt * 1.8, 0, 1));
      }

      // Live slope-match pitch telemetry relative to landing surface beneath the rider (same sign convention as this.pitch)
      this.slopePitchTarget = clamp(newGroundPitch, -MAX_AIR_PITCH, MAX_AIR_PITCH);
      this.pitchError = this.pitch - this.slopePitchTarget;
      this.pitchMatch01 = clamp(1 - Math.abs(this.pitchError) / 0.42, 0, 1);

      // During _launchSnapGraceSec, ground-snapping is completely disabled; only a real downward landing can re-ground
      const canLand = this._launchSnapGraceSec <= 0
        ? (this.vy <= 0.6 && this.y <= dualWheelGroundY)
        : (this.vy < -0.5 && this.y <= dualWheelGroundY + 0.03);

      if (canLand) {
        const rawLandingVy = this.vy;
        const impactVel = Math.max(0, -this.vy + dualGroundSlopeVel);
        const landAirtime = this.airtime;
        const peakDropHeight = this._airPeakHeightAboveGround;
        const pitchErr = newGroundPitch - this.pitch; // positive = nose below slope (front hits first)
        const pitchMismatch = Math.abs(pitchErr);
        const perfectSlopeMatch = landAirtime >= 0.35 && pitchMismatch <= 0.14;
        const counterPumpActive = landAirtime > 0.22 && impactVel > 3.0 && (isPumpHolding || isHopHolding || this._preload > 0.08);
        let effImpactVel = counterPumpActive ? impactVel * 0.68 : impactVel; // 32% shock reduction on active counter-pump
        if (perfectSlopeMatch) {
          effImpactVel *= 0.70; // 30% landing bottom-out shock reduction on perfect slope match
        }

        this.y = dualWheelGroundY;
        this.vy = clamp(dualGroundSlopeVel, -15, 15);
        this.isGrounded = true;
        this._airPeakHeightAboveGround = 0;

        // Absorb landing into dual 200mm suspension, biased by pitch mismatch (nose-heavy loads fork, rear-heavy loads shock)
        const frontBias = clamp(1.0 + pitchErr * 1.15, 0.65, 1.45);
        const rearBias = clamp(1.0 - pitchErr * 1.15, 0.65, 1.45);
        const impactComp = clamp(effImpactVel / 14.0, 0, 0.9);
        this._forkVel += impactComp * 6.8 * frontBias;
        this._rearVel += impactComp * 7.2 * rearBias;
        this.hitImpact = Math.max(this.hitImpact, clamp(effImpactVel / 18.0, 0, 0.55));
        this.impactG = Math.max(this.impactG, Math.abs(effImpactVel) / 9.81);
        if (newSurf.surface !== 'wood' && newSurf.surface !== 'wallride') {
          this.roostIntensity = Math.max(this.roostIntensity, clamp(effImpactVel / 12.0, 0, 1.0));
        }

        if (landAirtime >= 0.15) {
          this._recentLandingTimer = 0.35;
        }
        const absLandWhip = Math.abs(this._airWhipAngle);
        const absLandRoll = Math.abs(this.airRoll);
        const peakWhipAbs = Math.max(Math.abs(this._peakAirWhip), this.airWhipPeak);
        const slopeMatched = pitchMismatch < 0.28;
        const whipStomped = peakWhipAbs >= WHIP_REWARD_THRESHOLD && absLandWhip <= WHIP_CLEAN_LANDING_MAX;
        const fromFeature = Boolean(this._launchedFromFeature);
        const landedOnTrack = Boolean(newSurf.onTrack && newSurf.surface !== 'offtrack');
        const inLandingZone = Boolean(newSurf.inLandingZone);
        const curSpdAtLand = Math.hypot(this.vx, this.vz);
        let landingCalloutFired = false;
        let landingBoostUsed = 0;
        const MAX_SINGLE_LANDING_BOOST = 2.5;
        let landingMultiplierUsed = false;
        const awardLandingFlow = (points, allowMult = true) => {
          const stepMult = allowMult && !landingMultiplierUsed;
          if (stepMult) landingMultiplierUsed = true;
          this._awardFlow(points, stepMult);
        };
        const applyLandingBoost = (rawBoost, dirX, dirZ) => {
          const remaining = MAX_SINGLE_LANDING_BOOST - landingBoostUsed;
          if (remaining <= 0) return;
          const actual = Math.min(rawBoost, remaining);
          landingBoostUsed += actual;
          this.vx += dirX * actual;
          this.vz += dirZ * actual;
          const boostedSpd = Math.hypot(this.vx, this.vz);
          if (boostedSpd > MAX_SPEED_MS) {
            const s = MAX_SPEED_MS / boostedSpd;
            this.vx *= s;
            this.vz *= s;
          }
        };

        // Whip-Snap: crisp lateral rear-tire bite impulse when landing with a noticeable mid-air whip
        if (absLandWhip > 0.14) {
          this.whipSnapIntensity = Math.max(this.whipSnapIntensity, clamp(absLandWhip / MAX_AIR_WHIP, 0, 1));
          const snapDir = -Math.sign(this._airWhipAngle) || 0;
          if (snapDir !== 0) {
            const snapImpulse = snapDir * this.whipSnapIntensity * 1.45;
            this.vx += rx * snapImpulse;
            this.vz += rz * snapImpulse;
          }
        }

        // v37 Casing detection vs Clean landing evaluation (after jump > 0.32s)
        const flatHardHit = !inLandingZone && effImpactVel > 9.5;
        const isCasedLanding = landAirtime > 0.32 && (newSurf.caseZone01 > 0.35 || flatHardHit);
        const isCleanZoneLanding = !isCasedLanding && landAirtime > 0.32 && inLandingZone && pitchMismatch < 0.22;

        // Run whip/OTB/casing crash checks BEFORE awarding counter-pump or landing flow bonuses
        const bigAirDrop = peakDropHeight > BIG_AIR_DROP_M || landAirtime >= 0.78;
        if (absLandWhip > WHIP_CRASH_THRESHOLD && curSpdAtLand > 5.5 && this.crashTimer <= 0) {
          // Extreme sideways whip touchdown -> hard washout crash
          const whipDir = Math.sign(this._airWhipAngle) || 1;
          this._beginCrash(-Math.max(effImpactVel, 10.6), 'СРЫВ В ЗАНОСЕ', -rx * whipDir, -rz * whipDir);
        } else if (Math.abs(this.pitch) > 0.58 && pitchMismatch > 0.52 && this.crashTimer <= 0) {
          // Extreme pitch-over on touchdown -> flip / tumble crash
          this._beginCrash(-Math.max(effImpactVel, 9.5), 'ПЕРЕВОРОТ', -fx, -fz);
        } else if (bigAirDrop && pitchMismatch > BIG_AIR_PITCH_CRASH && this.crashTimer <= 0) {
          // Big-air nose-heavy / tail-heavy landing punishment
          this._beginCrash(-Math.max(effImpactVel, 9.2), pitchErr > 0 ? 'ВЫЛЕТ ЧЕРЕЗ РУЛЬ' : 'ПАДЕНИЕ НА СПИНУ', -Math.sin(this.yaw), -Math.cos(this.yaw));
        } else if (effImpactVel > OTB_IMPACT_VEL && pitchMismatch > OTB_PITCH_MISMATCH && this.crashTimer <= 0) {
          // Honest OTB / flat-landing crash (counter-pump reduces effImpactVel by 32%)
          this._beginCrash(-effImpactVel, 'ВЫЛЕТ ЧЕРЕЗ РУЛЬ', -Math.sin(this.yaw), -Math.cos(this.yaw));
        } else if (isCasedLanding && this.crashTimer <= 0) {
          // Casing penalty: bottom out, -22%..-45% speed loss, stamina hit, Flow loss, event seq increment
          const zoneSev = newSurf.caseZone01 > 0.35 ? clamp((newSurf.caseZone01 - 0.35) / 0.65, 0, 1) : 0;
          const vySev = !inLandingZone ? clamp((effImpactVel - 9.0) / 5.5, 0, 1) : 0;
          const caseSev = clamp(0.45 + Math.max(zoneSev, vySev) * 0.55, 0.45, 1.0);
          this.lastLandingType = 'cased';
          this.casingIntensity = caseSev;
          this.bottomOutIntensity = 1.0;
          this.casingEventSeq += 1;
          this._analyticsCasingCount += 1;
          const keepMult = lerp(0.78, 0.55, (caseSev - 0.45) / 0.55);
          this.vx *= keepMult;
          this.vz *= keepMult;
          this.stamina01 = clamp(this.stamina01 - 0.18, 0, 1);
          this.flowMultiplier = Math.max(FLOW_MULTIPLIER_MIN, this.flowMultiplier - 1.0);
          this.flowDecay = 0;
          this.hitImpact = Math.max(this.hitImpact, clamp(0.45 + caseSev * 0.5, 0, 1));
          this._forkVel += 6.5 * caseSev;
          this._rearVel += 8.2 * caseSev;
          this.lastAirDuration = landAirtime;
          this._lastLandingTimer = 0;
          if ((zoneSev > 0.55 && caseSev > 0.88 && curSpdAtLand > 14.0) || (flatHardHit && effImpactVel > 14.5)) {
            this._beginCrash(-Math.max(effImpactVel, 11.5), 'НЕДОЛЁТ (ПРОБОЙ)', -fx, -fz);
          } else {
            this._triggerCallout('НЕДОЛЁТ!', 1.65, '#ff595e');
            landingCalloutFired = true;
          }
        } else {
          if (isCleanZoneLanding && this.crashTimer <= 0) {
            this.lastLandingType = 'clean';
            this.casingIntensity = 0;
            this._analyticsCleanLandings += 1;
            const cleanBonusMs = lerp(1.4, 2.4, clamp(1.0 - pitchMismatch / 0.22, 0, 1));
            applyLandingBoost(cleanBonusMs, fx, fz);
            awardLandingFlow(FLOW_POINTS.landingZone, true);
            this._triggerCallout('ЧИСТЫЙ ПРИЁМ!', 1.6, '#38f59a');
            landingCalloutFired = true;
          } else if (landAirtime > 0.18) {
            this.lastLandingType = 'flat';
          }
          if (counterPumpActive && this.crashTimer <= 0) {
            this._counterPumpTimer = 0.45;
            this.counterPumpSuccess = true;
            // Preserve 96% of forward speed instead of scrubbing speed on heavy compression
            const spdNow = Math.hypot(this.vx, this.vz);
            const minKeepSpd = curSpdAtLand * 0.96;
            if (spdNow > 0.1 && spdNow < minKeepSpd) {
              const boostScale = minKeepSpd / spdNow;
              this.vx *= boostScale;
              this.vz *= boostScale;
            }
            awardLandingFlow(140, true);
            this._triggerCallout('КОНТР-ПАМП!', 1.6, '#ff4d8d');
            landingCalloutFired = true;
          }

          if (absLandWhip > WHIP_PENALTY_START && landAirtime >= 0.18) {
            // Sideways whip touchdown penalty: scrub speed, camera/bike wobble, lateral kick, and Flow decay
            const whipSev = clamp((absLandWhip - WHIP_PENALTY_START) / (WHIP_CRASH_THRESHOLD - WHIP_PENALTY_START), 0, 1);
            const scrubFactor = counterPumpActive ? 0.96 : lerp(0.86, 0.62, whipSev);
            this.vx *= scrubFactor;
            this.vz *= scrubFactor;
            const whipDir = Math.sign(this._airWhipAngle) || 1;
            const whipKick = whipDir * lerp(1.4, 3.0, whipSev);
            this.vx += rx * whipKick;
            this.vz += rz * whipKick;
            this._rollVel += whipDir * lerp(2.8, 5.2, whipSev);
            this.hitImpact = Math.max(this.hitImpact, lerp(0.28, 0.62, whipSev));
            this.flowDecay = Math.max(0, this.flowDecay - lerp(0.35, 0.75, whipSev));
            if (whipSev > 0.55 && !counterPumpActive) {
              this.flowMultiplier = Math.max(FLOW_MULTIPLIER_MIN, this.flowMultiplier - 1.0);
            }
            this.lastAirDuration = landAirtime;
            this._lastLandingTimer = 0;
            if (!counterPumpActive) {
              this._triggerCallout('SKETCHY WHIP!', 1.35);
            }
          } else if (landAirtime >= 0.25) {
            this.lastAirDuration = landAirtime;
            this._lastLandingTimer = 0;

            if (whipStomped && landedOnTrack && landAirtime >= 0.35 && slopeMatched) {
              const curSpd = Math.hypot(this.vx, this.vz);
              const dirX = curSpd > 0.1 ? this.vx / curSpd : fx;
              const dirZ = curSpd > 0.1 ? this.vz / curSpd : fz;
              applyLandingBoost(LANDING_BOOST_WHIP, dirX, dirZ);
              awardLandingFlow(FLOW_POINTS.cleanWhip, true);
              this._triggerCallout('ЧИСТЫЙ ВИП!', 1.7);
              landingCalloutFired = true;
            } else if (landedOnTrack && fromFeature && landAirtime > 0.45 && slopeMatched) {
              const curSpd = Math.hypot(this.vx, this.vz);
              const dirX = curSpd > 0.1 ? this.vx / curSpd : fx;
              const dirZ = curSpd > 0.1 ? this.vz / curSpd : fz;
              applyLandingBoost(LANDING_BOOST_STOMPED, dirX, dirZ);
              awardLandingFlow(FLOW_POINTS.stomped, true);
              this._triggerCallout('STOMPED!', 1.7);
              landingCalloutFired = true;
            } else if (landedOnTrack && landAirtime >= 0.85) {
              this._triggerCallout(`BIG AIR ${landAirtime.toFixed(1)}s!`, 1.8);
              landingCalloutFired = true;
            } else if (fromFeature && slopeMatched && landedOnTrack && Math.hypot(this.vx, this.vz) > 6) {
              const curSpd = Math.hypot(this.vx, this.vz);
              if (curSpd > 0.1) {
                applyLandingBoost(LANDING_BOOST_STOMPED, this.vx / curSpd, this.vz / curSpd);
              }
              awardLandingFlow(FLOW_POINTS.stomped, true);
              this._triggerCallout('STOMPED!', 1.6);
              landingCalloutFired = true;
            }

            // Clean landing-zone chute bonus (+1.15 m/s forward boost capped at 2.5 m/s total, +150 Flow)
            if (inLandingZone && landedOnTrack && landAirtime >= 0.35 && this.crashTimer <= 0) {
              applyLandingBoost(1.15, fx, fz);
              awardLandingFlow(FLOW_POINTS.landingZone, true);
              if (!landingCalloutFired) {
                this._triggerCallout('В СКЛОН!', 1.5);
                landingCalloutFired = true;
              }
            }

            // Perfect slope-match landing bonus (+1.25 m/s carry capped at 2.5 m/s total, +120 Flow)
            if (perfectSlopeMatch && this.crashTimer <= 0) {
              applyLandingBoost(1.25, fx, fz);
              awardLandingFlow(FLOW_POINTS.slopeMatch, true);
              if (!landingCalloutFired) {
                this._triggerCallout('В УГОЛ!', 1.4);
                landingCalloutFired = true;
              }
            }
          }
        }

        // Scrub landing roll check (on non-crash landing): excessive residual roll scrubs ~14% speed + brief wobble
        if (this.crashTimer <= 0 && absLandRoll > SCRUB_LAND_PENALTY_ROLL) {
          this.vx *= 0.86;
          this.vz *= 0.86;
          this._rollVel += (Math.sign(this.airRoll) || 1) * 3.0;
          this.hitImpact = Math.max(this.hitImpact, 0.28);
        }

        this.airtime = 0;
        this._peakAirWhip = 0;
        this._maxAirWhipAbs = 0;
        this.airWhipPeak = 0;
        this._launchedFromFeature = false;
        this._scrubArmTimer = 0;
        this._scrubbedTakeoff = false;
        this.scrubActive = false;
      }
    }

    this._prevGroundPitch = newGroundPitch;

    // -----------------------------------------------------------------
    // 5. Progressive 200mm Air Spring, HBO, Asymmetric Damping & Bar Twitch
    // -----------------------------------------------------------------
    const curSpdForRough = Math.hypot(this.vx, this.vz);
    this._chatterPhase += dt * (14.0 + curSpdForRough * 1.4);
    const frontSProps = safeSurfaceProps(frontSurf.onTrack ? frontSurf.surface : 'offtrack');
    const rearSProps = safeSurfaceProps(rearSurf.onTrack ? rearSurf.surface : 'offtrack');
    const frontIsRockOrRoot =
      frontSurf.surface === 'rock' ||
      frontSurf.surface === 'rock_garden' ||
      frontSurf.featureKind === 'rock_garden' ||
      frontSurf.surface === 'root';
    const rearIsRockOrRoot =
      rearSurf.surface === 'rock' ||
      rearSurf.surface === 'rock_garden' ||
      rearSurf.featureKind === 'rock_garden' ||
      rearSurf.surface === 'root';
    const pumpChatterMult = isPumpHolding ? 0.40 : (curSpdForRough > 8.0 ? 1.45 : 1.0);
    const frontChatterNoise = this.isGrounded
      ? frontSProps.chatter * (frontIsRockOrRoot ? pumpChatterMult : 1.0) * (Math.sin(this._chatterPhase * 1.7) * 0.5 + Math.sin(this._chatterPhase * 3.1) * 0.5)
      : 0;
    const rearPhase = this._chatterPhase - WHEELBASE * 2.2;
    const rearChatterNoise = this.isGrounded
      ? rearSProps.chatter * (rearIsRockOrRoot ? pumpChatterMult : 1.0) * (Math.sin(rearPhase * 1.7) * 0.5 + Math.sin(rearPhase * 3.1) * 0.5)
      : 0;

    // Wheel-to-ground contact deltas relative to chassis pitch plane
    const sinPitch = Math.sin(this.pitch);
    const frontGroundDeltaM = this.isGrounded ? (frontSurf.y - (this.y + sinPitch * HALF_WHEELBASE)) : 0;
    const rearGroundDeltaM = this.isGrounded ? (rearSurf.y - (this.y - sinPitch * HALF_WHEELBASE)) : 0;
    const frontContactComp = clamp(frontGroundDeltaM / SUSP_TRAVEL_M, -0.25, 0.70);
    const rearContactComp = clamp(rearGroundDeltaM / SUSP_TRAVEL_M, -0.25, 0.70);

    // High-frequency bump velocity impulses when each wheel strikes a roller/root/rock edge
    const frontEdgeKick = (this.isGrounded && frontDeltaRate > 1.2) ? clamp((frontDeltaRate - 1.2) * 0.38, 0, 3.6) : 0;
    const rearEdgeKick = (this.isGrounded && rearDeltaRate > 1.2) ? clamp((rearDeltaRate - 1.2) * 0.38, 0, 3.6) : 0;
    if (frontEdgeKick > 0) this._forkVel += frontEdgeKick;
    if (rearEdgeKick > 0) this._rearVel += rearEdgeKick;

    // Crisp micro-deflections on front fork/handlebars from rock gardens & rough off-line terrain (±0.16 rad damped spring)
    const frontIsRough =
      frontIsRockOrRoot ||
      !frontSurf.onTrack ||
      frontSurf.surface === 'offtrack';
    let barTwitchTarget = 0;
    if (this.isGrounded && (frontIsRough || frontEdgeKick > 0.3)) {
      const roughAmp = frontIsRough
        ? (frontIsRockOrRoot ? 0.14 * (isPumpHolding ? 0.40 : 1.0) : 0.075)
        : 0;
      const spdScale = clamp(curSpdForRough / 14.0, 0.2, 1.0);
      barTwitchTarget = (Math.sin(this._chatterPhase * 4.3) * 0.65 + Math.cos(this._chatterPhase * 7.1) * 0.35) * roughAmp * spdScale;
      if (frontEdgeKick > 0.3) {
        const edgeKickDir = Math.sin(this._chatterPhase * 3.7 + this.z * 2.1);
        this._barTwitchVel += edgeKickDir * clamp(frontEdgeKick * 0.55 * (isPumpHolding ? 0.40 : 1.0), 0, 1.8);
      }
    }
    const barTwitchAcc = (barTwitchTarget - this.barTwitch) * 140.0 - this._barTwitchVel * 18.0;
    this._barTwitchVel += barTwitchAcc * dt;
    this.barTwitch = clamp(this.barTwitch + this._barTwitchVel * dt, -0.16, 0.16);

    const compressInput = Math.max(this._preload, this._pumpCompression);
    const brakeDiveTarget = this.isGrounded ? this.brakeDive * 0.52 : 0;
    const rearLiftTarget = this.isGrounded ? -this.brakeDive * 0.22 : 0;
    const preloadTarget = this.isGrounded ? compressInput * 0.48 : 0;
    const cornerComp = this.isGrounded ? this.cornerLoad01 * 0.28 : 0;
    const manualForkShift = this.isGrounded ? clamp(this._manualBias * 0.22, -0.22, 0.22) : 0;
    const manualRearShift = this.isGrounded ? clamp(-this._manualBias * 0.24, -0.18, 0.28) : 0;
    const baseSag = this.isGrounded ? 0.16 : 0.0;

    const targetFork = clamp(baseSag + brakeDiveTarget + preloadTarget + cornerComp + frontContactComp * 0.55 + manualForkShift + frontChatterNoise * 0.18, 0, 1);
    const targetRear = clamp(baseSag + rearLiftTarget + preloadTarget * 0.9 + cornerComp * 1.1 + rearContactComp * 0.55 + manualRearShift + rearChatterNoise * 0.16, 0, 1);

    const kSpring = 68.0;
    const forkComp01 = clamp(this.forkCompression, 0, 1);
    const rearComp01 = clamp(this.rearCompression, 0, 1);

    // Progressive 200mm air-spring curve: ramps strongly toward bottom-out
    const kForkEff = kSpring * (1 + 2.2 * Math.pow(forkComp01, 2.6));
    const kRearEff = (kSpring * 0.92) * (1 + 2.2 * Math.pow(rearComp01, 2.6));

    // Asymmetric damping: fast high-speed compression absorption (_forkVel > 0) vs controlled rebound (_forkVel <= 0)
    // Plus velocity-sensitive Hydraulic Bottom-Out (HBO) oil damping in the final 25% of travel (comp01 > 0.75)
    const forkHbo01 = (forkComp01 > 0.75 && this._forkVel > 0) ? (forkComp01 - 0.75) / 0.25 : 0;
    const rearHbo01 = (rearComp01 > 0.75 && this._rearVel > 0) ? (rearComp01 - 0.75) / 0.25 : 0;
    const cForkHbo = forkHbo01 * forkHbo01 * 28.0 * (1.0 + Math.min(this._forkVel, 8.0) * 0.18);
    const cRearHbo = rearHbo01 * rearHbo01 * 28.0 * (1.0 + Math.min(this._rearVel, 8.0) * 0.18);
    const cForkEff = clamp((this._forkVel > 0 ? 9.2 : 14.2) + cForkHbo, 6.0, 48.0);
    const cRearEff = clamp((this._rearVel > 0 ? 9.2 : 14.2) + cRearHbo, 6.0, 48.0);

    const forkAcc = (targetFork - this.forkCompression) * kForkEff - this._forkVel * cForkEff;
    this._forkVel += forkAcc * dt;
    this.forkCompression = clamp(this.forkCompression + this._forkVel * dt, 0, 1);

    const rearAcc = (targetRear - this.rearCompression) * kRearEff - this._rearVel * cRearEff;
    this._rearVel += rearAcc * dt;
    this.rearCompression = clamp(this.rearCompression + this._rearVel * dt, 0, 1);

    this.frontSuspComp = this.forkCompression;
    this.rearSuspComp = this.rearCompression;

    // Bottom-out spike when comp01 > 0.85 under high compression velocity + HBO G-load contribution
    const maxComp01 = Math.max(this.forkCompression, this.rearCompression);
    const maxCompVel = Math.max(
      this.forkCompression > 0.85 ? this._forkVel : 0,
      this.rearCompression > 0.85 ? this._rearVel : 0
    );
    if (maxComp01 > 0.85 && maxCompVel > 0.5) {
      const depth01 = (maxComp01 - 0.85) / 0.15;
      const spike = clamp(depth01 * (0.45 + 0.55 * clamp(maxCompVel / 6.0, 0, 1)), 0, 1);
      this.bottomOutIntensity = Math.max(this.bottomOutIntensity, spike);
      this.impactG = Math.max(this.impactG, Math.max(forkHbo01, rearHbo01) * 1.8 + spike * 1.2);
    }

    // Severe bottom-out crash punishment at very high speed on bad pitch
    if (
      this.bottomOutIntensity > 0.88 &&
      curSpdForRough > 17.5 &&
      Math.abs(this.pitchError) > 0.30 &&
      this._recentLandingTimer > 0 &&
      this.crashTimer <= 0
    ) {
      this._beginCrash(-Math.max(curSpdForRough * 0.55, 9.0), 'ПРОБИТИЕ ПОДВЕСКИ', -fx, -fz);
    }

    // -----------------------------------------------------------------
    // 6. Derived Telemetry, Wheel Spin, Gear, Splits & Finish Detection
    // -----------------------------------------------------------------
    const finalSpeed = Math.hypot(this.vx, this.vz);
    this.speedMs = finite(finalSpeed, 0);
    this.speedKmh = this.speedMs * 3.6;
    if (this.speedKmh > this.topSpeedKmh) {
      this.topSpeedKmh = this.speedKmh;
    }
    if (this.speedKmh > this._analyticsMaxSpeedKmh) {
      this._analyticsMaxSpeedKmh = this.speedKmh;
    }
    this._analyticsSpeedSum += this.speedKmh;
    this._analyticsSpeedSamples += 1;

    // 7-speed DH cassette gear selection
    if (this.speedKmh < 12) this.gear = 1;
    else if (this.speedKmh < 20) this.gear = 2;
    else if (this.speedKmh < 29) this.gear = 3;
    else if (this.speedKmh < 39) this.gear = 4;
    else if (this.speedKmh < 50) this.gear = 5;
    else if (this.speedKmh < 62) this.gear = 6;
    else this.gear = 7;

    // Wheel spin angle (wrapped smoothly; allow full rear-wheel visual lockup under full rear brake)
    const wheelSpeed = this.speedMs * (1 - Math.max(this.brakeFront * 0.85, this.brakeRear * 1.0));
    this.wheelSpinRad = (this.wheelSpinRad + (wheelSpeed / WHEEL_RADIUS) * dt) % (Math.PI * 200);

    // Progressive mud/dirt accumulation rate (0..1) and roost intensity (0..1) telemetry
    const speedNorm = clamp(this.speedMs / 18.0, 0, 1);
    const slipNorm = clamp(Math.abs(this._lastVRight || 0) / 6.0, 0, 1);
    if (this.isGrounded) {
      let baseMud = 0.28 * speedNorm;
      if (this.surface === 'wood' || this.surface === 'wallride') {
        baseMud = 0.04 * speedNorm;
      } else if (this.surface === 'rock') {
        baseMud = 0.12 * speedNorm;
      }
      if (this.offTrack) baseMud += 0.48 * Math.max(0.25, speedNorm);
      if (this._isDrifting) baseMud += 0.36;
      baseMud += slipNorm * 0.22 + this.cornerLoad01 * 0.12 * speedNorm;
      this.mudAccumRate = clamp(baseMud, 0, 1);

      const isDirtOrOff = this.offTrack || (this.surface !== 'wood' && this.surface !== 'wallride');
      const targetRoost = isDirtOrOff
        ? clamp(
            (this._isDrifting ? 0.55 + 0.45 * slipNorm : 0) +
              (this.offTrack ? 0.28 * speedNorm : 0) +
              this.cornerLoad01 * speedNorm * 0.32 +
              (this._recentLandingTimer > 0 ? 0.45 : 0),
            0,
            1
          )
        : 0;
      const roostRate = targetRoost > this.roostIntensity ? 14.0 : 4.2;
      this.roostIntensity = clamp(lerp(this.roostIntensity, targetRoost, clamp(dt * roostRate, 0, 1)), 0, 1);
    } else {
      this.mudAccumRate = 0;
      this.roostIntensity = Math.max(0, this.roostIntensity - dt * 3.8);
    }

    // Sector split checkpoints unified via track.manifest.checkpoints / track.checkpoints
    const checkpoints = this._getCheckpoints();
    while (this._nextSplitIdx < checkpoints.length) {
      const cpZ = checkpoints[this._nextSplitIdx];
      const crossedSplit = this._finishDir > 0 ? this.z >= cpZ : this.z <= cpZ;
      if (crossedSplit) {
        const timeSec = finite(this.elapsedSec, 0);
        const prevTimeSec = this.currentSplits.length > 0
          ? finite(this.currentSplits[this.currentSplits.length - 1], 0)
          : 0;
        const sectorTimeSec = Math.max(0, timeSec - prevTimeSec);
        const idx = this._nextSplitIdx;
        this.currentSplits.push(timeSec);
        this._splitSeq += 1;
        this._lastSplit = {
          sectorIndex: idx,
          timeSec,
          z: finite(this.z, 0),
        };
        this.lastSplitEvent = {
          seq: this._splitSeq,
          index: idx,
          sectorIndex: idx,
          total: checkpoints.length,
          timeSec,
          sectorTimeSec,
          z: finite(this.z, 0),
        };
        this._nextSplitIdx++;
      } else {
        break;
      }
    }

    // Progress & Finish line crossing
    const totalDist = this._finishZ - this._startZ;
    if (Math.abs(totalDist) > 1e-3) {
      this.progress01 = clamp((this.z - this._startZ) / totalDist, 0, 1);
      const profileIdx = Math.min(31, Math.max(0, Math.floor(this.progress01 * 32)));
      if (profileIdx > this._analyticsLastProfileIdx) {
        const spd = finite(this.speedKmh, 0);
        const fillStart = this._analyticsLastProfileIdx < 0 ? 0 : this._analyticsLastProfileIdx + 1;
        for (let pi = fillStart; pi <= profileIdx; pi++) {
          this._speedProfile[pi] = spd;
        }
        this._analyticsLastProfileIdx = profileIdx;
      }
      const crossed = this._finishDir > 0 ? this.z >= this._finishZ : this.z <= this._finishZ;
      if (crossed && !this.finished) {
        this.finished = true;
        this.finishTimeSec = this.elapsedSec;
        this._triggerCallout('FINISH!', 3.0);
      }
    } else {
      this.progress01 = 0;
    }
  }

  _resolveNearbyObstacles() {
    if (this.crashTimer > 0 || this._crashRestartReady || this.finished) return;
    if (!this.track || typeof this.track.getNearbyObstacles !== 'function') return;

    const list = this._nearbyObstacles;
    list.length = 0;
    try {
      this.track.getNearbyObstacles(this.x, this.z, OBSTACLE_SEARCH_RADIUS, list);
    } catch {
      return;
    }
    if (!list.length) return;

    for (let i = 0; i < list.length; i++) {
      const obs = list[i];
      if (!obs) continue;
      const ox = finite(obs.x, NaN);
      const oz = finite(obs.z, NaN);
      const oy = finite(obs.y, 0);
      const or = finite(obs.radius, 0);
      const oh = finite(obs.height, 0);
      if (!Number.isFinite(ox) || !Number.isFinite(oz) || or <= 0) continue;

      // Vertical clearance: jumped cleanly over a low log/rock
      if (this.y > oy + oh + 0.12) continue;

      const dx = this.x - ox;
      const dz = this.z - oz;
      const dist = Math.hypot(dx, dz);
      const minDist = or + OBSTACLE_BIKE_RADIUS;
      if (dist >= minDist) continue;

      const nx = dist > 1e-4 ? dx / dist : 1;
      const nz = dist > 1e-4 ? dz / dist : 0;
      const pen = minDist - dist;
      this.x += nx * (pen + 0.03);
      this.z += nz * (pen + 0.03);

      const vx = this.vx;
      const vz = this.vz;
      const speed = Math.hypot(vx, vz);
      const vInto = -(vx * nx + vz * nz);
      if (vInto <= 0) continue;

      const hitDot = speed > 0.5 ? (vInto / speed) : 1.0;
      const kind = typeof obs.kind === 'string' && obs.kind.length > 0 ? obs.kind : 'obstacle';

      const isHardCrash =
        (vInto >= 5.0 && hitDot >= 0.45) ||
        vInto >= 7.2 ||
        (kind === 'tree' && speed >= 8.5 && hitDot >= 0.35);

      if (isHardCrash) {
        let reason = 'УДАР О ПРЕПЯТСТВИЕ';
        if (kind === 'tree') reason = 'УДАР О ДЕРЕВО';
        else if (kind === 'rock') reason = 'УДАР О ВАЛУН';
        else if (kind === 'wood_rail' || kind === 'wood_post') reason = 'СТОЛКНОВЕНИЕ С ОПОРОЙ';
        else if (kind === 'log') reason = 'УДАР О БРЕВНО';
        else if (kind === 'sign') reason = 'СТОЛКНОВЕНИЕ СО СТОЙКОЙ';

        this._lastObstacleHit = {
          kind,
          severity: 'crash',
          speedMs: speed,
          seq: ++this._obstacleHitSeq,
        };
        this._beginCrash(-Math.max(vInto, speed * 0.6), reason, nx, nz);
        return;
      }

      // Glancing Collision / Deflection (stay on bike!)
      const vDotN = -vInto;
      this.vx -= vDotN * 1.12 * nx;
      this.vz -= vDotN * 1.12 * nz;
      const scrubFactor = clamp(1.0 - hitDot * 0.45 - 0.12, 0.25, 0.85);
      this.vx *= scrubFactor;
      this.vz *= scrubFactor;

      const newSpd = Math.hypot(this.vx, this.vz);
      if (newSpd > 0.6) {
        const velYaw = Math.atan2(this.vx, this.vz);
        const yawDiff = normalizeAngle(velYaw - this.yaw);
        this.yaw = normalizeAngle(this.yaw + yawDiff * clamp(0.45 + hitDot * 0.35, 0.3, 0.8));
      }

      const sideSign = (this.vx * nz - this.vz * nx) >= 0 ? 1 : -1;
      this._barTwitchVel += sideSign * clamp(vInto * 0.45, 0.6, 2.2);
      this.barTwitch = clamp(this.barTwitch + sideSign * clamp(vInto * 0.025, 0.04, 0.14), -0.16, 0.16);
      const impactPulse = clamp(vInto / 6.0, 0.3, 0.85);
      this.hitImpact = Math.max(this.hitImpact, impactPulse);
      this._forkVel += impactPulse * 5.0;
      this._rearVel += impactPulse * 3.2;

      if (this._obstacleScrapeCooldown <= 0) {
        this._obstacleScrapeCooldown = OBSTACLE_SCRAPE_COOLDOWN_SEC;
        this._lastObstacleHit = {
          kind,
          severity: 'scrape',
          speedMs: vInto,
          seq: ++this._obstacleHitSeq,
        };
      }
    }
  }

  _resolveColliders() {
    const colliders = this._getColliders();
    if (!colliders.length) return;

    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (!c) continue;
      const cx = finite(c.x, NaN);
      const cz = finite(c.z, NaN);
      const cr = finite(c.radius, 0);
      if (!Number.isFinite(cx) || !Number.isFinite(cz) || cr <= 0) continue;

      const minDist = cr + BIKE_RADIUS;
      const dx = this.x - cx;
      const dz = this.z - cz;
      const distSq = dx * dx + dz * dz;

      if (distSq < minDist * minDist) {
        // Height-aware vertical clearance check: cleanly jump over low rocks/stumps
        const obsSurf = this._querySurfaceInto(cx, cz, this._surfTemp);
        const obsHeight = Number.isFinite(c.height) && c.height > 0
          ? c.height
          : (c.kind === 'tree' ? 12.0 : cr * 1.4);
        if (this.y > obsSurf.y + obsHeight) {
          continue;
        }

        const dist = Math.sqrt(distSq);
        const pen = minDist - dist;
        const nx = dist > 1e-5 ? dx / dist : Math.cos(this.yaw);
        const nz = dist > 1e-5 ? dz / dist : -Math.sin(this.yaw);

        // Push bike cleanly outside collider
        this.x = cx + nx * (minDist + 0.02);
        this.z = cz + nz * (minDist + 0.02);

        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) {
          const spd = Math.hypot(this.vx, this.vz);
          const impactAlign = spd > 1e-3 ? (-vn / spd) : 1.0;
          const isShallowGlance = impactAlign < 0.52 || (pen < minDist * 0.28 && vn > CRASH_IMPACT_SPEED * 1.15);

          if (!isShallowGlance && vn < CRASH_IMPACT_SPEED && this.crashTimer <= 0) {
            // Direct head-on impact -> ragdoll ejection crash
            this._beginCrash(vn, 'УДАР О ПРЕПЯТСТВИЕ', nx, nz);
          } else {
            // Survivable glancing deflection: modest lateral push-out, gentle speed scrub & rattle
            const impact = clamp(-vn / 14.0, 0.12, isShallowGlance ? 0.65 : 1.0);
            const bounce = isShallowGlance ? 1.15 : 1.35;
            const scrub = isShallowGlance ? 0.90 : 0.74;
            this.vx -= (bounce * vn) * nx;
            this.vz -= (bounce * vn) * nz;
            this.vx *= scrub;
            this.vz *= scrub;
            this.hitImpact = Math.max(this.hitImpact, impact);
            this._forkVel += impact * 4.5;
            this._rearVel += impact * 3.0;
          }
        }
      }
    }
  }

  /**
   * Returns a clean snapshot of all physics state fields, guaranteed finite & non-null
   * (except lastSplit which is null prior to crossing the first checkpoint).
   */
  getState() {
    const brakeFront = finite(this.brakeFront, 0);
    const brakeRear = finite(this.brakeRear, 0);
    const gradePct = finite(this.gradePct, 0);
    const s = this._stateSnapshot;

    s.x = finite(this.x, 0);
    s.y = finite(this.y, 0);
    s.z = finite(this.z, 0);
    s.vx = finite(this.vx, 0);
    s.vy = finite(this.vy, 0);
    s.vz = finite(this.vz, 0);
    s.yaw = finite(this.yaw, 0);
    s.pitch = finite(this.pitch, 0);
    s.roll = finite(this.roll, 0);
    s.steerAngle = finite(this.steerAngle, 0);
    s.speedMs = finite(this.speedMs, 0);
    s.speedKmh = finite(this.speedKmh, 0);
    s.gradePct = gradePct;
    s.gear = finite(this.gear, 1);
    s.forkCompression = finite(this.forkCompression, 0);
    s.rearCompression = finite(this.rearCompression, 0);
    s.frontSuspComp = clamp(finite(this.frontSuspComp, this.forkCompression), 0, 1);
    s.rearSuspComp = clamp(finite(this.rearSuspComp, this.rearCompression), 0, 1);
    s.bottomOutIntensity = clamp(finite(this.bottomOutIntensity, 0), 0, 1);
    s.impactG = Math.max(0, finite(this.impactG, 0));
    s.barTwitch = clamp(finite(this.barTwitch, 0), -0.16, 0.16);
    s.counterSteerBar = finite(this.counterSteerBar, 0);
    s.brakeDive = clamp(finite(this.brakeDive, 0), 0, 1);
    s.rearSlipAngle = finite(this.rearSlipAngle, 0);
    s.tireLoadFront = clamp(finite(this.tireLoadFront, 0.95), 0.3, 1.6);
    s.tireLoadRear = clamp(finite(this.tireLoadRear, 1.05), 0.3, 1.6);
    s.counterPumpSuccess = Boolean(this.counterPumpSuccess);
    s.whipSnapIntensity = clamp(finite(this.whipSnapIntensity, 0), 0, 1);
    s.cornerLoad01 = finite(this.cornerLoad01, 0);
    s.brakeFront = brakeFront;
    s.brakeRear = brakeRear;
    s.brake = Math.max(brakeFront, brakeRear);
    s.pedaling = Boolean(this._isPedaling);
    s.slope = finite(gradePct / 100, 0);
    s.preload01 = finite(Math.max(this._preload, this._pumpCompression), 0);
    s.airWhipAngle = finite(this._airWhipAngle, 0);
    s.airWhipPeak = finite(this.airWhipPeak, 0);
    s.airRoll = clamp(finite(this.airRoll, 0), -MAX_AIR_ROLL, MAX_AIR_ROLL);
    s.scrubActive = Boolean(this.scrubActive);
    s.scrubIntensity = clamp(finite(this.scrubIntensity, 0), 0, 1);
    s.slopePitchTarget = clamp(finite(this.slopePitchTarget, 0), -MAX_AIR_PITCH, MAX_AIR_PITCH);
    s.pitchError = finite(this.pitchError, 0);
    s.pitchMatch01 = clamp(finite(this.pitchMatch01, 1), 0, 1);

    if (this._lastSplit) {
      const ls = this._lastSplitSnapshot;
      ls.sectorIndex = this._lastSplit.sectorIndex;
      ls.timeSec = this._lastSplit.timeSec;
      ls.z = this._lastSplit.z;
      s.lastSplit = ls;
    } else {
      s.lastSplit = null;
    }

    const srcSplits = this.currentSplits;
    const dstSplits = this._currentSplitsSnapshot;
    const splitLen = srcSplits.length;
    dstSplits.length = splitLen;
    for (let i = 0; i < splitLen; i++) {
      dstSplits[i] = srcSplits[i];
    }
    s.currentSplits = dstSplits;

    if (this.lastSplitEvent) {
      const lse = this._lastSplitEventSnapshot;
      const ev = this.lastSplitEvent;
      lse.seq = ev.seq;
      lse.index = ev.index;
      lse.sectorIndex = ev.sectorIndex;
      lse.total = ev.total;
      lse.timeSec = ev.timeSec;
      lse.sectorTimeSec = ev.sectorTimeSec;
      lse.z = ev.z;
      s.lastSplitEvent = lse;
    } else {
      s.lastSplitEvent = null;
    }

    s.checkpointsPassed = Math.max(0, Math.round(finite(this._nextSplitIdx, 0)));
    s.checkpointCount = this._getCheckpoints().length;
    s.isGrounded = Boolean(this.isGrounded);
    s.airtime = finite(this.airtime, 0);
    s.airTime = s.airtime;
    s.lastAirDuration = finite(this.lastAirDuration, 0);
    s.surface = typeof this.surface === 'string' && this.surface.length > 0 ? this.surface : 'dirt';
    s.progress01 = finite(this.progress01, 0);
    s.finished = Boolean(this.finished);
    s.finishTimeSec = finite(this.finishTimeSec, 0);
    s.elapsedSec = finite(this.elapsedSec, 0);
    s.topSpeedKmh = finite(this.topSpeedKmh, 0);
    s.totalAirtimeSec = finite(this.totalAirtimeSec, 0);
    s.stamina01 = finite(this.stamina01, 1);
    s.flowScore = Math.round(finite(this.flowScore, 0));
    s.flowMultiplier = Math.round(clamp(finite(this.flowMultiplier, FLOW_MULTIPLIER_MIN), FLOW_MULTIPLIER_MIN, FLOW_MULTIPLIER_MAX));
    s.flowDecay = finite(clamp(this.flowDecay, 0, 1), 0);
    s.mudAccumRate = finite(clamp(this.mudAccumRate, 0, 1), 0);
    s.roostIntensity = finite(clamp(this.roostIntensity, 0, 1), 0);
    s.trickCount = Math.round(finite(this.trickCount, 0));
    s.crashed = this.crashTimer > 0 || this._crashRestartReady;
    s.crashElapsed = finite(this._crashElapsed, 0);
    s.crashDuration = finite(this._crashDuration, CRASH_RAGDOLL_DURATION_SEC);
    s.crashRestartReady = Boolean(this._crashRestartReady);
    s.crashReason = typeof this._crashReason === 'string' ? this._crashReason : '';
    s.crashEvent = this._crashEvent;
    s.hadCrash = Boolean(this.hadCrash);
    s.eventCallout = typeof this.eventCallout === 'string' ? this.eventCallout : '';
    s.eventCalloutColor = typeof this.eventCalloutColor === 'string' ? this.eventCalloutColor : '';
    s.activeLineChoice = this._activeLineChoice || null;
    s.hitImpact = finite(this.hitImpact, 0);
    s.offTrack = Boolean(this.offTrack);
    s.isDrifting = Boolean(this._isDrifting);
    s.lateralSlip = finite(Math.abs(this._lastVRight || 0), 0);
    s.wheelSpinRad = finite(this.wheelSpinRad, 0);
    s.isManual = Boolean(this._manualHoldTimer > 0.04 && this._manualStumbleTimer <= 0);
    s.manualBalance = clamp(this._manualBalance, 0, 1);
    s.manualStumble = this._manualStumbleTimer > 0;
    s.lastObstacleHit = this._lastObstacleHit;
    s.pumpActive = Boolean(this._pumpActive);
    s.pumpCharge = clamp(finite(this._pumpCompression, 0), 0, 1);
    s.pumpZoneQuality = clamp(finite(this._pumpZoneQuality, 0), 0, 1);
    s.pumpBoostEvent = this._pumpBoostEvent;
    // v36 Hardcore physics exports
    s.frontWashout01 = clamp(finite(this.frontWashout01, 0), 0, 1);
    s.rearLock01 = clamp(finite(this.rearLock01, 0), 0, 1);
    s.wobbleAmp = clamp(finite(this.wobbleAmp, 0), 0, 1);
    s.wobblePhase = finite(this.wobblePhase, 0);
    s.wobbleActive = Boolean(this.wobbleActive);
    s.casingIntensity = clamp(finite(this.casingIntensity, 0), 0, 1);
    s.lastLandingType = typeof this.lastLandingType === 'string' ? this.lastLandingType : 'none';
    s.casingEventSeq = Math.max(0, Math.round(finite(this.casingEventSeq, 0)));
    s.pumpPhase = typeof this.pumpPhase === 'string' ? this.pumpPhase : 'idle';
    s.pumpTimingScore = clamp(finite(this.pumpTimingScore, 0), 0, 1);
    s.onWetRoot = Boolean(this.onWetRoot);
    s.wetRootSlip = clamp(finite(this.wetRootSlip, 0), 0, 1);
    s.offCamberRad = clamp(finite(this.offCamberRad, 0), -0.65, 0.65);
    s.onOffCamber = Boolean(this.onOffCamber);
    s.onALine = Boolean(this.onALine);
    s.aLineRisk = clamp(finite(this.aLineRisk, 0), 0, 1);
    s.splitChoiceSeq = Math.max(0, Math.round(finite(this.splitChoiceSeq, 0)));
    s.lastSplitChoice = typeof this.lastSplitChoice === 'string' ? this.lastSplitChoice : '';

    return s;
  }

  /**
   * Returns a plain object snapshot of per-run telemetry analytics for the
   * Finish-Screen Run Breakdown. Intended for race finish / UI requests only
   * (never called per-frame).
   */
  getRunAnalytics() {
    const avgSpeedKmh = this._analyticsSpeedSamples > 0
      ? this._analyticsSpeedSum / this._analyticsSpeedSamples
      : 0;
    const pumpAccuracyPct = this._analyticsPumpAttempts > 0
      ? Math.round((this._analyticsPerfectPumps / this._analyticsPumpAttempts) * 100)
      : 0;

    const sectorTimes = [];
    let prev = 0;
    const splits = this.currentSplits;
    for (let i = 0; i < splits.length; i++) {
      const t = finite(splits[i], prev);
      sectorTimes.push(Math.max(0, t - prev));
      prev = t;
    }
    const finalTime = this.finished
      ? finite(this.finishTimeSec, prev)
      : finite(this.elapsedSec, prev);
    if (this.finished || finalTime > prev) {
      sectorTimes.push(Math.max(0, finalTime - prev));
    }

    return {
      maxSpeedKmh: finite(this._analyticsMaxSpeedKmh, 0),
      avgSpeedKmh: finite(avgSpeedKmh, 0),
      airTimeTotalSec: finite(this._analyticsAirTimeTotalSec, 0),
      maxAirTimeSec: finite(this._analyticsMaxAirTimeSec, 0),
      pumpCount: this._analyticsPumpAttempts,
      perfectPumpCount: this._analyticsPerfectPumps,
      pumpAccuracyPct,
      aLineCount: this._analyticsALineCount,
      cleanLandings: this._analyticsCleanLandings,
      casingCount: this._analyticsCasingCount,
      crashCount: this._analyticsCrashCount,
      speedProfile: Array.from(this._speedProfile),
      sectorTimes,
    };
  }
}

export { FIXED_DT };
export default BikePhysicsEngine;
