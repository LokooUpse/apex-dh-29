/**
 * BikeAudioAndVFX.js
 * Procedural MTB Web Audio Soundscape, Horizon-Stabilized FPV Helmet Camera,
 * Heroic Slope-Aware Chase Camera & 1-Draw-Call Rear-Wheel Dirt Roost VFX.
 *
 * Pure ES module — ZERO bare 'three' imports (accepts THREE in constructor).
 */

import { AudioSampleBank } from './AudioSampleBank.js';

const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
const lerp = (a, b, t) => a + (b - a) * t;
const dampFactor = (lambda, dt) => 1 - Math.exp(-lambda * dt);

const ROOST_COUNT = 60;
const GRAVITY = -9.81;

export class BikeAudioAndVFX {
  /**
   * @param {typeof import('three')} THREE
   * @param {import('three').Scene | null} scene
   * @param {object} [options]
   */
  constructor(THREE, scene, options = {}) {
    this.THREE = THREE;
    this.scene = scene || null;
    this.options = options || {};

    this._muted = Boolean(options.muted);
    this._suspended = false;
    const normVol = (v, fallback) => {
      if (v === undefined || v === null) return fallback;
      const n = Number(v);
      if (!Number.isFinite(n)) return fallback;
      return clamp(n > 1 ? n / 100 : n, 0, 1);
    };
    this._masterVolume = normVol(options.masterVolume, 0.75);
    this._ambientVolume = normVol(options.ambientVolume, 1.0);
    this._sfxVolume = normVol(options.sfxVolume, 1.0);
    this._getGroundHeight = typeof options.getGroundHeight === 'function' ? options.getGroundHeight : null;
    this._getObstacleClearance =
      typeof options.getObstacleClearance === 'function' ? options.getObstacleClearance : null;
    this._track = options.track || null;
    this.track = this._track;
    const bridgeZone =
      (this._track && this._track.manifest && this._track.manifest.bridgeZone) ||
      (this._track && this._track.bridgeZone) ||
      options.bridgeZone ||
      null;
    this._creekX =
      bridgeZone && typeof bridgeZone.creekX === 'number'
        ? bridgeZone.creekX
        : bridgeZone && typeof bridgeZone.x === 'number'
          ? bridgeZone.x
          : 0;
    this._creekZ =
      bridgeZone && typeof bridgeZone.creekZ === 'number'
        ? bridgeZone.creekZ
        : bridgeZone && typeof bridgeZone.zCenter === 'number'
          ? bridgeZone.zCenter
          : bridgeZone && typeof bridgeZone.zMin === 'number' && typeof bridgeZone.zMax === 'number'
            ? (bridgeZone.zMin + bridgeZone.zMax) * 0.5
            : typeof options.creekZ === 'number'
              ? options.creekZ
              : 262;
    this._disposed = false;

    // ─── Camera State ────────────────────────────────────────────
    this._cameraInitialized = false;
    this._baseFovFpv =
      options.baseFov !== undefined && Number.isFinite(Number(options.baseFov))
        ? clamp(Number(options.baseFov), 65, 105)
        : 68;
    this._baseFovChase =
      options.baseFov !== undefined && Number.isFinite(Number(options.baseFov))
        ? clamp(this._baseFovFpv - 8, 58, 95)
        : 58;
    this._currentFov = 62;
    this._landingDip = 0;
    this._landingDipVel = 0;
    this._camImpactDip = 0;
    this._camImpactDipVel = 0;
    this._camBrakeDive = 0;
    this._landingFovPunch = 0;
    this._landingFovPunchVel = 0;
    this._fpvBankRoll = 0;
    this._trauma = 0;
    this._shakeTime = 0;
    this._prevGrounded = true;
    this._prevCrashed = false;
    this._airTime = 0;
    this._prevSpeedKmh = 0;
    this._prevVerticalVel = 0;
    this._prevSuspComp = 0;
    this._suspVelSmoothed = 0;
    this._accelSmoothed = 0;
    this._dollyOffset = 0;
    this._prevEventCallout = '';
    this._prevFinished = false;
    this._prevCheckpointsPassed = 0;
    this._slowMoFactor = 0;
    this._simTimeSec = 0;
    this._lastChimeTime = -Infinity;
    this._lastCalloutTickTime = -Infinity;
    this._prevCameraMode = 'fpv';
    this._prevGear = 1;
    this._lastShiftTime = -Infinity;
    this._lastTapeTearTime = -Infinity;
    this._lastBodyThudTime = -Infinity;
    this._lastBikeClatterTime = -Infinity;
    this._lastBottomOutTime = -Infinity;
    this._prevBottomOutActive = false;
    this._lastChainSlapTime = -Infinity;
    this._prevCounterPumpSuccess = false;
    this._lastCounterPumpTime = -Infinity;
    this._chainSlapTimer = 0;
    this._chaseLatPush = 0;
    this._chaseHeightLift = 0;
    this._chaseDistScale = 1;
    this._prevRagdollActive = false;
    this._ragdollChaseYaw = 0;
    this._ragdollOrbitTime = 0;
    this._ragdollFovBoost = 0;

    // v27 Air-Control camera & audio state
    this._chaseAirRoll = 0;
    this._chaseAirLookDrop = 0;
    this._scrubFovPunch = 0;
    this._prevScrubActive = false;
    this._prevAirWhip = 0;
    this._prevAirRoll = 0;
    this._lastWhooshTime = -Infinity;

    // v33 Obstacle hit & pump surge feedback + throttled audio resume guard
    this._prevObstacleHitSeq = 0;
    this._prevPumpBoostSeq = 0;
    this._pumpFovPunch = 0;
    this._pumpFovPunchVel = 0;
    this._lastObstacleHitTime = -Infinity;
    this._lastPumpBoostTime = -Infinity;
    this._lastResumeAttemptTime = -Infinity;

    // v36 Audio feedback state (casing, wobble, wet roots, split braking, A-Line choice)
    this._prevCasingEventSeq = 0;
    this._lastCasingEventTime = -Infinity;
    this._lastWetRootSlapTime = -Infinity;
    this._prevSplitChoiceSeq = 0;
    this._lastSplitChoiceTime = -Infinity;

    this._chasePos = THREE ? new THREE.Vector3() : null;
    this._chaseLook = THREE ? new THREE.Vector3() : null;
    this._ragdollFpvQuat = THREE ? new THREE.Quaternion() : null;
    this._ragdollTargetQuat = THREE ? new THREE.Quaternion() : null;
    this._ragdollFocusPos = THREE ? new THREE.Vector3() : null;

    // Pre-allocated scratch math objects (zero per-frame allocations)
    if (THREE) {
      this._vPos = new THREE.Vector3();
      this._vLook = new THREE.Vector3();
      this._vDir = new THREE.Vector3();
      this._vUp = new THREE.Vector3(0, 1, 0);
      this._vWorldUp = new THREE.Vector3(0, 1, 0);
      this._vRight = new THREE.Vector3();
      this._vRear = new THREE.Vector3();
      this._vFwd = new THREE.Vector3();
      this._vTmp = new THREE.Vector3();
      this._vTmp2 = new THREE.Vector3();
      this._vScale = new THREE.Vector3();
      this._vEuler = new THREE.Euler(0, 0, 0, 'YXZ');
      this._qTmp = new THREE.Quaternion();
      this._qWorld = new THREE.Quaternion();
      this._qFlipY = new THREE.Quaternion(0, 1, 0, 0);
      this._mTmp = new THREE.Matrix4();
      this._colorDirt = new THREE.Color(0x9b7a56);
      this._colorMud = new THREE.Color(0x6e5238);
      this._colorRock = new THREE.Color(0xa6a39e);
      this._colorWood = new THREE.Color(0xb89668);
      this._colorTmp = new THREE.Color();
    }

    // ─── Web Audio State ─────────────────────────────────────────
    this._ctx = null;
    this._audioReady = false;
    this._masterGain = null;
    this._masterLowpass = null;
    this._masterCompressor = null;
    this._reverbConvolver = null;
    this._reverbSend = null;
    this._reverbWetGain = null;
    this._noiseSources = [];
    this._oscillators = [];

    // Tire rolling noise chain
    this._tireFilter = null;
    this._tireGain = null;
    this._rockRattleFilter = null;
    this._rockRattleGain = null;
    this._woodResFilter = null;
    this._woodResGain = null;
    this._wallResLfo = null;
    this._wallResLfoGain = null;
    this._gritLfo = null;
    this._gritLfoGain = null;

    // Dedicated lateral drift / gravel skid noise layer
    this._driftSkidFilter = null;
    this._driftSkidGain = null;

    // Percussive rear freehub pawl-click chain
    this._hubBuffer = null;
    this._hubSrc = null;
    this._hubFilter = null;
    this._hubGain = null;

    // Wind rush chain (speed-driven)
    this._windFilter = null;
    this._windGain = null;

    // Living alpine pine forest wind bed (always gently audible, gusts with LFO)
    this._alpineWindFilter = null;
    this._alpineWindGain = null;
    this._alpineWindLfo = null;
    this._alpineWindLfoGain = null;
    this._alpineGustFilterLfo = null;
    this._alpineGustFilterLfoGain = null;

    // Positional alpine creek / stream audio anchored at wooden bridge
    this._creekLowFilter = null;
    this._creekHighFilter = null;
    this._creekLowGain = null;
    this._creekHighGain = null;
    this._creekMixGain = null;
    this._creekPanner = null;
    this._creekLfo = null;
    this._creekLfoGain = null;

    // Hydraulic brake friction hiss & subtle resonant squeak chain
    this._brakeFilter = null;
    this._brakeGain = null;
    this._brakeHissFilter = null;
    this._brakeHissGain = null;
    this._brakeSquealOsc = null;
    this._brakeSquealFilter = null;
    this._brakeSquealGain = null;

    // v36 Handlebar/spoke wobble rattle & rear-lock cuttie skid layers
    this._wobbleFilter = null;
    this._wobbleGain = null;
    this._rearLockFilter = null;
    this._rearLockGain = null;

    // Subtle drivetrain pedaling hum/whir chain
    this._drivetrainOsc = null;
    this._drivetrainFilter = null;
    this._drivetrainGain = null;

    // Reusable noise buffers for landing thud, chain-slap, and crash bursts
    this._whiteBuffer = null;
    this._pinkBuffer = null;

    // ─── Hybrid Studio Sample Bank & Ambience Loops ──────────────
    this.sampleBank = new AudioSampleBank();
    this._windLoopsStarted = false;
    this._windLightSrc = null;
    this._windHeavySrc = null;
    this._windLightGain = null;
    this._windHeavyGain = null;
    this._windGustCooldown = 2.0;
    this._grainTimer = 0;
    this._woodCreakCooldown = 0;
    this._lastGearClickTime = -Infinity;
    this._lastUiSfxTime = -Infinity;
    this._uiSfxTimers = new Set();
    this._currentSurface = 'dirt';
    this._prevPedaling = false;

    // ─── 1-Draw-Call Rear-Wheel Dirt Roost VFX ───────────────────
    this._roostMesh = null;
    this._roostGeo = null;
    this._roostMat = null;
    this._roostCursor = 0;
    this._roostSpawnAccum = 0;
    this._roostPx = new Float32Array(ROOST_COUNT);
    this._roostPy = new Float32Array(ROOST_COUNT);
    this._roostPz = new Float32Array(ROOST_COUNT);
    this._roostVx = new Float32Array(ROOST_COUNT);
    this._roostVy = new Float32Array(ROOST_COUNT);
    this._roostVz = new Float32Array(ROOST_COUNT);
    this._roostLife = new Float32Array(ROOST_COUNT);
    this._roostMaxLife = new Float32Array(ROOST_COUNT);
    this._roostBaseScale = new Float32Array(ROOST_COUNT);
    this._roostRotX = new Float32Array(ROOST_COUNT);
    this._roostRotY = new Float32Array(ROOST_COUNT);
    this._roostSpin = new Float32Array(ROOST_COUNT);

    this._enableLegacyRoost = Boolean(options.enableLegacyRoost);
    if (this._enableLegacyRoost) this._initRoostVFX();
  }

  /**
   * Updates the active track reference and refreshes positional creek/bridge audio coordinates.
   * @param {object | null} track
   */
  setTrack(track) {
    this._track = track || null;
    this.track = this._track;
    const bridgeZone =
      (this._track && this._track.manifest && this._track.manifest.bridgeZone) ||
      (this._track && this._track.bridgeZone) ||
      this.options.bridgeZone ||
      null;
    this._creekX =
      bridgeZone && typeof bridgeZone.creekX === 'number'
        ? bridgeZone.creekX
        : bridgeZone && typeof bridgeZone.x === 'number'
          ? bridgeZone.x
          : 0;
    this._creekZ =
      bridgeZone && typeof bridgeZone.creekZ === 'number'
        ? bridgeZone.creekZ
        : bridgeZone && typeof bridgeZone.zCenter === 'number'
          ? bridgeZone.zCenter
          : bridgeZone && typeof bridgeZone.zMin === 'number' && typeof bridgeZone.zMax === 'number'
            ? (bridgeZone.zMin + bridgeZone.zMax) * 0.5
            : typeof this.options.creekZ === 'number'
              ? this.options.creekZ
              : 262;
  }

  /**
   * Smoothly modulates the master low-pass filter for cinematic slow-motion crash audio.
   * @param {number} factor01 0 = normal (20000 Hz), 1 = muffled crash impact (650 Hz)
   */
  setSlowMoFactor(factor01) {
    const f = clamp(Number(factor01) || 0, 0, 1);
    this._slowMoFactor = f;
    if (!this._ctx || !this._masterLowpass) return;
    try {
      const now = this._ctx.currentTime;
      const cutoff = 20000 * Math.pow(650 / 20000, f);
      this._masterLowpass.frequency.setTargetAtTime(cutoff, now, 0.04);
    } catch {
      // Ignore if context is closed
    }
  }

  /**
   * Resets transient camera, impact, and event-edge state on restart/respawn
   * so restarting mid-air never fires a phantom landing thud or camera dip.
   */
  resetState(initialFov) {
    this._bridgeCreakCooldown = 0;
    this._prevGrounded = true;
    this._prevCrashed = false;
    this._landingDip = 0;
    this._landingDipVel = 0;
    this._camImpactDip = 0;
    this._camImpactDipVel = 0;
    this._camBrakeDive = 0;
    this._landingFovPunch = 0;
    this._landingFovPunchVel = 0;
    this._fpvBankRoll = 0;
    this._trauma = 0;
    this._cameraInitialized = false;
    this._prevFinished = false;
    this._prevCheckpointsPassed = 0;
    this._slowMoFactor = 0;
    this._airTime = 0;
    this._prevSpeedKmh = 0;
    this._prevVerticalVel = 0;
    this._prevSuspComp = 0;
    this._suspVelSmoothed = 0;
    this._accelSmoothed = 0;
    this._dollyOffset = 0;
    this._prevEventCallout = '';
    this._prevGear = 1;
    this._simTimeSec = 0;
    if (this._uiSfxTimers && this._uiSfxTimers.size > 0) {
      for (const timerId of this._uiSfxTimers) {
        clearTimeout(timerId);
      }
      this._uiSfxTimers.clear();
    }
    this._lastShiftTime = -Infinity;
    this._lastTapeTearTime = -Infinity;
    this._lastBodyThudTime = -Infinity;
    this._lastBikeClatterTime = -Infinity;
    this._lastBottomOutTime = -Infinity;
    this._prevBottomOutActive = false;
    this._lastChainSlapTime = -Infinity;
    this._prevCounterPumpSuccess = false;
    this._lastCounterPumpTime = -Infinity;
    this._lastChimeTime = -Infinity;
    this._lastCalloutTickTime = -Infinity;
    this._chainSlapTimer = 0;
    this._chaseLatPush = 0;
    this._chaseHeightLift = 0;
    this._chaseDistScale = 1;
    this._prevRagdollActive = false;
    this._ragdollChaseYaw = 0;
    this._ragdollOrbitTime = 0;
    this._ragdollFovBoost = 0;
    this._chaseAirRoll = 0;
    this._chaseAirLookDrop = 0;
    this._scrubFovPunch = 0;
    this._prevScrubActive = false;
    this._prevAirWhip = 0;
    this._prevAirRoll = 0;
    this._lastWhooshTime = -Infinity;
    this._prevObstacleHitSeq = 0;
    this._prevPumpBoostSeq = 0;
    this._pumpFovPunch = 0;
    this._pumpFovPunchVel = 0;
    this._lastObstacleHitTime = -Infinity;
    this._lastPumpBoostTime = -Infinity;
    this._prevCasingEventSeq = 0;
    this._lastCasingEventTime = -Infinity;
    this._lastWetRootSlapTime = -Infinity;
    this._prevSplitChoiceSeq = 0;
    this._lastSplitChoiceTime = -Infinity;
    this._grainTimer = 0;
    this._woodCreakCooldown = 0;
    this._windGustCooldown = 2.0;
    this._lastGearClickTime = -Infinity;
    this._currentSurface = 'dirt';
    this._prevPedaling = false;
    if (typeof initialFov === 'number' && Number.isFinite(initialFov)) {
      this._currentFov = clamp(initialFov, 35, 110);
    }

    if (this._ctx) {
      try {
        const now = this._ctx.currentTime;
        const loopGainKeys = [
          '_tireGain',
          '_rockRattleGain',
          '_woodResGain',
          '_driftSkidGain',
          '_hubGain',
          '_windGain',
          '_brakeGain',
          '_brakeHissGain',
          '_brakeSquealGain',
          '_wobbleGain',
          '_rearLockGain',
          '_drivetrainGain',
          '_drivetrainNoiseGain',
        ];
        for (const key of loopGainKeys) {
          const node = this[key];
          if (node && node.gain) {
            node.gain.cancelScheduledValues(now);
            node.gain.setValueAtTime(0, now);
          }
        }
        if (this._masterLowpass && this._masterLowpass.frequency) {
          this._masterLowpass.frequency.cancelScheduledValues(now);
          this._masterLowpass.frequency.setValueAtTime(20000, now);
        }
        if (this._masterGain && this._masterGain.gain && !this._suspended) {
          const targetMaster = this._muted ? 0 : this._masterVolume;
          this._masterGain.gain.cancelScheduledValues(now);
          this._masterGain.gain.setValueAtTime(targetMaster, now);
        }
      } catch {
        // Ignore if context is closed
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  //  VFX INITIALIZATION (Single InstancedMesh Draw Call)
  // ═══════════════════════════════════════════════════════════════
  _initRoostVFX() {
    const THREE = this.THREE;
    if (!THREE || !this.scene || typeof THREE.InstancedMesh !== 'function') return;

    this._roostGeo = new THREE.IcosahedronGeometry(0.11, 0);
    this._roostMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0.0,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });

    this._roostMesh = new THREE.InstancedMesh(this._roostGeo, this._roostMat, ROOST_COUNT);
    this._roostMesh.name = 'RearWheelDirtRoost';
    this._roostMesh.frustumCulled = false;
    this._roostMesh.castShadow = false;
    this._roostMesh.receiveShadow = false;

    // Initialize all instances hidden (scale 0)
    this._mTmp.makeScale(0, 0, 0);
    for (let i = 0; i < ROOST_COUNT; i++) {
      this._roostLife[i] = 0;
      this._roostMaxLife[i] = 1;
      this._roostMesh.setMatrixAt(i, this._mTmp);
      this._roostMesh.setColorAt(i, this._colorDirt);
    }
    this._roostMesh.instanceMatrix.needsUpdate = true;
    if (this._roostMesh.instanceColor) {
      this._roostMesh.instanceColor.needsUpdate = true;
    }

    this.scene.add(this._roostMesh);
  }

  // ═══════════════════════════════════════════════════════════════
  //  WEB AUDIO INITIALIZATION & CONTROL
  // ═══════════════════════════════════════════════════════════════
  /**
   * Safely initializes/resumes AudioContext on first user gesture.
   * Never throws in headless or unsupported environments.
   */
  unlockAudio() {
    if (this._disposed) return;
    try {
      const AudioCtx =
        (typeof globalThis !== 'undefined' &&
          (globalThis.AudioContext || globalThis.webkitAudioContext)) ||
        null;
      if (!AudioCtx) return;

      if (!this._ctx) {
        this._ctx = new AudioCtx();
        this._buildAudioGraph(this._ctx);
      }

      if (!this._suspended && this._ctx.state === 'suspended' && typeof this._ctx.resume === 'function') {
        const p = this._ctx.resume();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (!this._disposed && !this._suspended) this._restoreMasterGainAndFilter();
          }).catch(() => {});
        }
      } else if (!this._suspended && this._ctx.state === 'running') {
        this._restoreMasterGainAndFilter();
      }
      if (this.sampleBank && typeof this.sampleBank.preload === 'function') {
        this.sampleBank
          .preload(this._ctx)
          .then(() => this._startWindSampleLoops())
          .catch(() => {});
      }
      this._audioReady = true;
    } catch {
      // Gracefully no-op in headless/restricted environments
      this._audioReady = false;
    }
  }

  initAudio() {
    this.unlockAudio();
  }

  _restoreMasterGainAndFilter() {
    if (!this._ctx || this._disposed) return;
    try {
      const now = this._ctx.currentTime;
      if (this._masterGain && this._masterGain.gain) {
        const target = this._muted || this._suspended ? 0 : this._masterVolume;
        this._masterGain.gain.cancelScheduledValues(now);
        this._masterGain.gain.setValueAtTime(target, now);
      }
      if (this._masterLowpass && this._masterLowpass.frequency && this._slowMoFactor <= 0.001) {
        this._masterLowpass.frequency.cancelScheduledValues(now);
        this._masterLowpass.frequency.setValueAtTime(20000, now);
      }
    } catch {
      // Ignore if context is closed
    }
  }

  /**
   * Cleanly toggles master audio mute.
   * @param {boolean} muted
   */
  setMuted(muted) {
    this._muted = Boolean(muted);
    if (!this._ctx || !this._masterGain) return;
    try {
      const now = this._ctx.currentTime;
      const target = this._muted || this._suspended ? 0 : this._masterVolume;
      this._masterGain.gain.cancelScheduledValues(now);
      this._masterGain.gain.setTargetAtTime(target, now, 0.03);
    } catch {
      // Ignore if context is closed
    }
  }

  /**
   * Live-updates master, ambient, and SFX volume multipliers (accepting 0..1 or 0..100).
   * Transitions smoothly using setTargetAtTime to prevent audio clicks.
   * @param {{ masterVolume?: number, ambientVolume?: number, sfxVolume?: number }} [settings]
   */
  setAudioSettings({ masterVolume, ambientVolume, sfxVolume } = {}) {
    const normalize = (val) => {
      const n = Number(val);
      if (!Number.isFinite(n)) return null;
      return clamp(n > 1 ? n / 100 : n, 0, 1);
    };

    if (masterVolume !== undefined) {
      const v = normalize(masterVolume);
      if (v !== null) this._masterVolume = v;
    }
    if (ambientVolume !== undefined) {
      const v = normalize(ambientVolume);
      if (v !== null) this._ambientVolume = v;
    }
    if (sfxVolume !== undefined) {
      const v = normalize(sfxVolume);
      if (v !== null) this._sfxVolume = v;
    }

    if (!this._ctx) return;
    try {
      const now = this._ctx.currentTime;
      if (this._masterGain) {
        const targetMaster = this._muted || this._suspended ? 0 : this._masterVolume;
        this._masterGain.gain.cancelScheduledValues(now);
        this._masterGain.gain.setTargetAtTime(targetMaster, now, 0.03);
      }
      if (this._alpineWindLfoGain) {
        this._alpineWindLfoGain.gain.setTargetAtTime(0.016 * this._ambientVolume, now, 0.05);
      }
      if (this._creekLfoGain) {
        this._creekLfoGain.gain.setTargetAtTime(0.025 * this._ambientVolume, now, 0.05);
      }
      if (this._ambientVolume <= 0.001) {
        if (this._alpineWindGain) this._alpineWindGain.gain.setTargetAtTime(0, now, 0.05);
        if (this._windLightGain) this._windLightGain.gain.setTargetAtTime(0, now, 0.05);
        if (this._windHeavyGain) this._windHeavyGain.gain.setTargetAtTime(0, now, 0.05);
        if (this._creekMixGain) this._creekMixGain.gain.setTargetAtTime(0, now, 0.05);
      }
      if (this._sfxVolume <= 0.001) {
        if (this._tireGain) this._tireGain.gain.setTargetAtTime(0, now, 0.04);
        if (this._rockRattleGain) this._rockRattleGain.gain.setTargetAtTime(0, now, 0.04);
        if (this._gritLfoGain) this._gritLfoGain.gain.setTargetAtTime(0, now, 0.04);
        if (this._woodResGain) this._woodResGain.gain.setTargetAtTime(0, now, 0.04);
        if (this._wallResLfoGain) this._wallResLfoGain.gain.setTargetAtTime(0, now, 0.04);
        if (this._driftSkidGain) this._driftSkidGain.gain.setTargetAtTime(0, now, 0.04);
        if (this._hubGain) this._hubGain.gain.setTargetAtTime(0, now, 0.04);
        if (this._windGain) this._windGain.gain.setTargetAtTime(0, now, 0.04);
        if (this._brakeGain) this._brakeGain.gain.setTargetAtTime(0, now, 0.04);
        if (this._brakeHissGain) this._brakeHissGain.gain.setTargetAtTime(0, now, 0.04);
        if (this._brakeSquealGain) this._brakeSquealGain.gain.setTargetAtTime(0, now, 0.04);
        if (this._wobbleGain) this._wobbleGain.gain.setTargetAtTime(0, now, 0.04);
        if (this._rearLockGain) this._rearLockGain.gain.setTargetAtTime(0, now, 0.04);
        if (this._drivetrainGain) this._drivetrainGain.gain.setTargetAtTime(0, now, 0.04);
      }
    } catch {
      // Ignore if context is closed
    }
  }

  /**
   * Live-updates base camera FOV (clamped to [65, 105]°) for FPV and scales Chase proportionally.
   * @param {number} fovDeg
   */
  setBaseFov(fovDeg) {
    const num = Number(fovDeg);
    if (!Number.isFinite(num)) return;
    const clamped = clamp(num, 65, 105);
    this._baseFovFpv = clamped;
    this._baseFovChase = clamp(clamped - 8, 58, 95);
  }

  /**
   * Cleanly suspends or resumes the AudioContext (e.g. on visibilitychange or pause).
   * @param {boolean} paused
   */
  setSuspended(paused) {
    this._suspended = Boolean(paused);
    if (!this._ctx) return;
    try {
      if (this._suspended) {
        if (this._ctx.state === 'running' && typeof this._ctx.suspend === 'function') {
          const p = this._ctx.suspend();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } else {
        if (this._ctx.state === 'running') {
          this._restoreMasterGainAndFilter();
        } else if (typeof this._ctx.resume === 'function') {
          const p = this._ctx.resume();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              if (!this._disposed && !this._suspended) this._restoreMasterGainAndFilter();
            }).catch(() => {});
          }
        }
        if (this.sampleBank && !this._windLoopsStarted && typeof this.sampleBank.preload === 'function') {
          this.sampleBank
            .preload(this._ctx)
            .then(() => this._startWindSampleLoops())
            .catch(() => {});
        }
      }
    } catch {
      // Ignore if context is closed or unavailable
    }
  }

  setPaused(paused) {
    this.setSuspended(paused);
  }

  /**
   * Suspends the AudioContext cleanly (for visibilitychange / webglcontextlost).
   */
  suspend() {
    this.setSuspended(true);
  }

  /**
   * Resumes the AudioContext cleanly (for visibilitychange / webglcontextrestored).
   */
  resume() {
    this.setSuspended(false);
  }

  _buildAudioGraph(ctx) {
    const now = ctx.currentTime;

    // Master gain -> slow-mo lowpass filter -> gentle master limiter/compressor -> destination
    this._masterGain = ctx.createGain();
    this._masterGain.gain.setValueAtTime(this._muted ? 0 : this._masterVolume, now);
    let masterOut = this._masterGain;
    if (typeof ctx.createBiquadFilter === 'function') {
      try {
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        const initCutoff = 20000 * Math.pow(650 / 20000, this._slowMoFactor || 0);
        lp.frequency.setValueAtTime(initCutoff, now);
        lp.Q.setValueAtTime(0.7, now);
        this._masterLowpass = lp;
        this._masterGain.connect(this._masterLowpass);
        masterOut = this._masterLowpass;
      } catch {
        this._masterLowpass = null;
      }
    } else {
      this._masterLowpass = null;
    }
    if (typeof ctx.createDynamicsCompressor === 'function') {
      try {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.setValueAtTime(-6, now);
        comp.knee.setValueAtTime(12, now);
        comp.ratio.setValueAtTime(6, now);
        comp.attack.setValueAtTime(0.004, now);
        comp.release.setValueAtTime(0.14, now);
        this._masterCompressor = comp;
        masterOut.connect(this._masterCompressor);
        this._masterCompressor.connect(ctx.destination);
      } catch {
        this._masterCompressor = null;
        masterOut.connect(ctx.destination);
      }
    } else {
      this._masterCompressor = null;
      masterOut.connect(ctx.destination);
    }

    // Subtle stereo outdoor forest/canyon space reverb (~0.55s soft alpine valley tail)
    const sampleRate = ctx.sampleRate || 44100;
    if (typeof ctx.createConvolver === 'function') {
      try {
        const irLen = Math.max(1, Math.floor(sampleRate * 0.55));
        const irBuffer = ctx.createBuffer(2, irLen, sampleRate);
        for (let ch = 0; ch < 2; ch++) {
          const data = irBuffer.getChannelData(ch);
          let lp = 0;
          // Slightly decorrelated outdoor reflections per stereo channel
          const earlyOffset = ch === 0 ? 0.042 : 0.058;
          const lateOffset = ch === 0 ? 0.115 : 0.138;
          for (let i = 0; i < irLen; i++) {
            const t = i / sampleRate;
            const env = Math.exp(-t * 5.8) * Math.min(1, t / 0.012);
            const raw = (Math.random() * 2 - 1) * env;
            // Gentle low-pass smoothing for natural pine-forest/rock-wall absorption
            lp = lp * 0.72 + raw * 0.28;
            let sample = lp * 0.55;
            // Soft valley slap / early reflections
            const dEarly = Math.abs(t - earlyOffset);
            if (dEarly < 0.008) sample += Math.exp(-dEarly * 320) * (ch === 0 ? 0.18 : 0.16);
            const dLate = Math.abs(t - lateOffset);
            if (dLate < 0.012) sample += Math.exp(-dLate * 240) * 0.11;
            data[i] = sample;
          }
        }
        this._reverbSend = ctx.createGain();
        this._reverbSend.gain.setValueAtTime(1.0, now);
        this._reverbConvolver = ctx.createConvolver();
        this._reverbConvolver.buffer = irBuffer;
        this._reverbWetGain = ctx.createGain();
        this._reverbWetGain.gain.setValueAtTime(0.19, now);
        this._reverbSend.connect(this._reverbConvolver);
        this._reverbConvolver.connect(this._reverbWetGain);
        this._reverbWetGain.connect(this._masterGain);
      } catch {
        this._reverbSend = null;
        this._reverbConvolver = null;
        this._reverbWetGain = null;
      }
    }

    // Pre-generate 2-second white and pink noise buffers
    const len = sampleRate * 2;
    this._whiteBuffer = ctx.createBuffer(1, len, sampleRate);
    const white = this._whiteBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      white[i] = Math.random() * 2 - 1;
    }

    this._pinkBuffer = ctx.createBuffer(1, len, sampleRate);
    const pink = this._pinkBuffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = white[i];
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      pink[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }

    // Pre-generate crisp percussive freehub pawl-click loop buffer (1.0s @ 180 clicks/sec baseline)
    // PlaybackRate scales cleanly with wheel speed so clicks stay sharp without sawtooth buzz.
    const hubLen = sampleRate;
    this._hubBuffer = ctx.createBuffer(1, hubLen, sampleRate);
    const hubData = this._hubBuffer.getChannelData(0);
    const clicksPerSec = 180;
    const clickPeriod = sampleRate / clicksPerSec;
    for (let c = 0; c < clicksPerSec; c++) {
      const startIdx = Math.floor(c * clickPeriod);
      const clickSamples = Math.min(Math.floor(sampleRate * 0.0024), hubLen - startIdx);
      const variance = 0.82 + (Math.sin(c * 12.9898) * 0.5 + 0.5) * 0.3;
      for (let j = 0; j < clickSamples; j++) {
        const t = j / sampleRate;
        const env = Math.exp(-t * 1850);
        const ping = Math.sin(2 * Math.PI * 2450 * t) * 0.55 + Math.sin(2 * Math.PI * 4120 * t) * 0.25;
        const snap = (white[(startIdx + j) % len] * 0.45);
        hubData[startIdx + j] += (ping + snap) * env * variance;
      }
    }

    // 1. Tire-on-Dirt / Gravel Rolling Hiss
    const tireSrc = ctx.createBufferSource();
    tireSrc.buffer = this._whiteBuffer;
    tireSrc.loop = true;
    this._tireFilter = ctx.createBiquadFilter();
    this._tireFilter.type = 'bandpass';
    this._tireFilter.frequency.setValueAtTime(550, now);
    this._tireFilter.Q.setValueAtTime(1.1, now);
    this._tireGain = ctx.createGain();
    this._tireGain.gain.setValueAtTime(0, now);
    tireSrc.connect(this._tireFilter);
    this._tireFilter.connect(this._tireGain);
    this._tireGain.connect(this._masterGain);
    tireSrc.start(now);
    this._noiseSources.push(tireSrc);

    // Rock crisp rattle layer
    this._rockRattleFilter = ctx.createBiquadFilter();
    this._rockRattleFilter.type = 'bandpass';
    this._rockRattleFilter.frequency.setValueAtTime(2200, now);
    this._rockRattleFilter.Q.setValueAtTime(2.6, now);
    this._rockRattleGain = ctx.createGain();
    this._rockRattleGain.gain.setValueAtTime(0, now);
    this._gritLfo = ctx.createOscillator();
    this._gritLfo.type = 'triangle';
    this._gritLfo.frequency.setValueAtTime(22, now);
    this._gritLfoGain = ctx.createGain();
    this._gritLfoGain.gain.setValueAtTime(0.0, now);
    this._gritLfo.connect(this._gritLfoGain);
    this._gritLfoGain.connect(this._rockRattleGain.gain);
    tireSrc.connect(this._rockRattleFilter);
    this._rockRattleFilter.connect(this._rockRattleGain);
    this._rockRattleGain.connect(this._masterGain);
    if (this._reverbSend) this._rockRattleGain.connect(this._reverbSend);
    this._gritLfo.start(now);
    this._oscillators.push(this._gritLfo);

    // Wood / Wallride hollow plank resonance layer
    this._woodResFilter = ctx.createBiquadFilter();
    this._woodResFilter.type = 'bandpass';
    this._woodResFilter.frequency.setValueAtTime(195, now);
    this._woodResFilter.Q.setValueAtTime(6.8, now);
    this._woodResGain = ctx.createGain();
    this._woodResGain.gain.setValueAtTime(0, now);

    // Subtle plank-seam thump modulation for wallrides & wooden decks
    this._wallResLfo = ctx.createOscillator();
    this._wallResLfo.type = 'triangle';
    this._wallResLfo.frequency.setValueAtTime(16, now);
    this._wallResLfoGain = ctx.createGain();
    this._wallResLfoGain.gain.setValueAtTime(0, now);
    this._wallResLfo.connect(this._wallResLfoGain);
    this._wallResLfoGain.connect(this._woodResGain.gain);
    this._wallResLfo.start(now);
    this._oscillators.push(this._wallResLfo);

    tireSrc.connect(this._woodResFilter);
    this._woodResFilter.connect(this._woodResGain);
    this._woodResGain.connect(this._masterGain);

    // 1b. Dedicated Lateral Drift / Gravel Skid Layer (driven by drift, lateral slip & hard carving)
    this._driftSkidFilter = ctx.createBiquadFilter();
    this._driftSkidFilter.type = 'bandpass';
    this._driftSkidFilter.frequency.setValueAtTime(1080, now);
    this._driftSkidFilter.Q.setValueAtTime(2.0, now);
    this._driftSkidGain = ctx.createGain();
    this._driftSkidGain.gain.setValueAtTime(0, now);
    tireSrc.connect(this._driftSkidFilter);
    this._driftSkidFilter.connect(this._driftSkidGain);
    this._driftSkidGain.connect(this._masterGain);

    // 2. Crisp Percussive Rear Freehub Pawl Clicks (looped impulse train)
    this._hubSrc = ctx.createBufferSource();
    this._hubSrc.buffer = this._hubBuffer;
    this._hubSrc.loop = true;
    this._hubSrc.playbackRate.setValueAtTime(0.6, now);

    this._hubFilter = ctx.createBiquadFilter();
    this._hubFilter.type = 'bandpass';
    this._hubFilter.frequency.setValueAtTime(2400, now);
    this._hubFilter.Q.setValueAtTime(2.6, now);

    this._hubGain = ctx.createGain();
    this._hubGain.gain.setValueAtTime(0, now);

    this._hubSrc.connect(this._hubFilter);
    this._hubFilter.connect(this._hubGain);
    this._hubGain.connect(this._masterGain);
    if (this._reverbSend) this._hubGain.connect(this._reverbSend);
    this._hubSrc.start(now);
    this._noiseSources.push(this._hubSrc);

    // 3. High-Speed Wind Rush (Low-pass filtered pink noise)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this._pinkBuffer;
    windSrc.loop = true;
    this._windFilter = ctx.createBiquadFilter();
    this._windFilter.type = 'lowpass';
    this._windFilter.frequency.setValueAtTime(240, now);
    this._windFilter.Q.setValueAtTime(0.8, now);
    this._windGain = ctx.createGain();
    this._windGain.gain.setValueAtTime(0, now);
    windSrc.connect(this._windFilter);
    this._windFilter.connect(this._windGain);
    this._windGain.connect(this._masterGain);
    windSrc.start(now);
    this._noiseSources.push(windSrc);

    // 4. Hydraulic Disc Brake Friction Hiss & Very Subtle Resonant Squeak
    const brakeSrc = ctx.createBufferSource();
    brakeSrc.buffer = this._whiteBuffer;
    brakeSrc.loop = true;

    this._brakeFilter = ctx.createBiquadFilter();
    this._brakeFilter.type = 'bandpass';
    this._brakeFilter.frequency.setValueAtTime(2100, now);
    this._brakeFilter.Q.setValueAtTime(1.8, now);
    this._brakeGain = ctx.createGain();
    this._brakeGain.gain.setValueAtTime(0, now);
    brakeSrc.connect(this._brakeFilter);
    this._brakeFilter.connect(this._brakeGain);
    this._brakeGain.connect(this._masterGain);

    // Secondary high-band friction rasp for authentic resin-on-steel rotor hiss
    this._brakeHissFilter = ctx.createBiquadFilter();
    this._brakeHissFilter.type = 'bandpass';
    this._brakeHissFilter.frequency.setValueAtTime(3600, now);
    this._brakeHissFilter.Q.setValueAtTime(4.8, now);
    this._brakeHissGain = ctx.createGain();
    this._brakeHissGain.gain.setValueAtTime(0, now);
    brakeSrc.connect(this._brakeHissFilter);
    this._brakeHissFilter.connect(this._brakeHissGain);
    this._brakeHissGain.connect(this._masterGain);

    brakeSrc.start(now);
    this._noiseSources.push(brakeSrc);

    // Very subtle bandpass-softened resonant squeak (replaces harsh 2950 Hz pure sine)
    this._brakeSquealOsc = ctx.createOscillator();
    this._brakeSquealOsc.type = 'triangle';
    this._brakeSquealOsc.frequency.setValueAtTime(2350, now);
    this._brakeSquealFilter = ctx.createBiquadFilter();
    this._brakeSquealFilter.type = 'bandpass';
    this._brakeSquealFilter.frequency.setValueAtTime(2400, now);
    this._brakeSquealFilter.Q.setValueAtTime(5.2, now);
    this._brakeSquealGain = ctx.createGain();
    this._brakeSquealGain.gain.setValueAtTime(0, now);
    this._brakeSquealOsc.connect(this._brakeSquealFilter);
    this._brakeSquealFilter.connect(this._brakeSquealGain);
    this._brakeSquealGain.connect(this._masterGain);
    this._brakeSquealOsc.start(now);
    this._oscillators.push(this._brakeSquealOsc);

    // 4b. v36 Rear Tire Lockup / Cuttie Skid (gritty low gravel/dirt rasp, reuses brakeSrc)
    this._rearLockFilter = ctx.createBiquadFilter();
    this._rearLockFilter.type = 'bandpass';
    this._rearLockFilter.frequency.setValueAtTime(640, now);
    this._rearLockFilter.Q.setValueAtTime(1.45, now);
    this._rearLockGain = ctx.createGain();
    this._rearLockGain.gain.setValueAtTime(0, now);
    brakeSrc.connect(this._rearLockFilter);
    this._rearLockFilter.connect(this._rearLockGain);
    this._rearLockGain.connect(this._masterGain);

    // 4c. v36 Handlebar / Spoke Wobble Rattle (bandpass noise modulated at wobblePhase, reuses brakeSrc)
    this._wobbleFilter = ctx.createBiquadFilter();
    this._wobbleFilter.type = 'bandpass';
    this._wobbleFilter.frequency.setValueAtTime(1650, now);
    this._wobbleFilter.Q.setValueAtTime(4.2, now);
    this._wobbleGain = ctx.createGain();
    this._wobbleGain.gain.setValueAtTime(0, now);
    brakeSrc.connect(this._wobbleFilter);
    this._wobbleFilter.connect(this._wobbleGain);
    this._wobbleGain.connect(this._masterGain);
    if (this._reverbSend) this._wobbleGain.connect(this._reverbSend);

    // 5. Alpine Pine Forest Wind Bed (soft organic bandpass pink noise with slow gust LFOs)
    // Stays gently audible even at 0 km/h so the mountain valley feels alive at the start gate.
    const alpineWindSrc = ctx.createBufferSource();
    alpineWindSrc.buffer = this._pinkBuffer;
    alpineWindSrc.loop = true;
    this._alpineWindFilter = ctx.createBiquadFilter();
    this._alpineWindFilter.type = 'bandpass';
    this._alpineWindFilter.frequency.setValueAtTime(340, now);
    this._alpineWindFilter.Q.setValueAtTime(0.72, now);
    this._alpineWindGain = ctx.createGain();
    this._alpineWindGain.gain.setValueAtTime(0.042 * this._ambientVolume, now);

    // Slow gust swell on gain
    this._alpineWindLfo = ctx.createOscillator();
    this._alpineWindLfo.type = 'sine';
    this._alpineWindLfo.frequency.setValueAtTime(0.17, now);
    this._alpineWindLfoGain = ctx.createGain();
    this._alpineWindLfoGain.gain.setValueAtTime(0.016 * this._ambientVolume, now);
    this._alpineWindLfo.connect(this._alpineWindLfoGain);
    this._alpineWindLfoGain.connect(this._alpineWindGain.gain);
    this._alpineWindLfo.start(now);
    this._oscillators.push(this._alpineWindLfo);

    // Slow gust sweep on bandpass cutoff
    this._alpineGustFilterLfo = ctx.createOscillator();
    this._alpineGustFilterLfo.type = 'sine';
    this._alpineGustFilterLfo.frequency.setValueAtTime(0.11, now);
    this._alpineGustFilterLfoGain = ctx.createGain();
    this._alpineGustFilterLfoGain.gain.setValueAtTime(115, now);
    this._alpineGustFilterLfo.connect(this._alpineGustFilterLfoGain);
    this._alpineGustFilterLfoGain.connect(this._alpineWindFilter.frequency);
    this._alpineGustFilterLfo.start(now);
    this._oscillators.push(this._alpineGustFilterLfo);

    alpineWindSrc.connect(this._alpineWindFilter);
    this._alpineWindFilter.connect(this._alpineWindGain);
    this._alpineWindGain.connect(this._masterGain);
    alpineWindSrc.start(now);
    this._noiseSources.push(alpineWindSrc);

    // 6. Positional Alpine Creek / Stream Audio (anchored under the wooden bridge)
    const creekLowSrc = ctx.createBufferSource();
    creekLowSrc.buffer = this._pinkBuffer;
    creekLowSrc.loop = true;
    this._creekLowFilter = ctx.createBiquadFilter();
    this._creekLowFilter.type = 'bandpass';
    this._creekLowFilter.frequency.setValueAtTime(390, now);
    this._creekLowFilter.Q.setValueAtTime(0.85, now);
    this._creekLowGain = ctx.createGain();
    this._creekLowGain.gain.setValueAtTime(0.22, now);

    const creekHighSrc = ctx.createBufferSource();
    creekHighSrc.buffer = this._whiteBuffer;
    creekHighSrc.loop = true;
    this._creekHighFilter = ctx.createBiquadFilter();
    this._creekHighFilter.type = 'bandpass';
    this._creekHighFilter.frequency.setValueAtTime(1850, now);
    this._creekHighFilter.Q.setValueAtTime(1.55, now);
    this._creekHighGain = ctx.createGain();
    this._creekHighGain.gain.setValueAtTime(0.085, now);

    // Subtle babbling water shimmer LFO on high sparkle layer
    this._creekLfo = ctx.createOscillator();
    this._creekLfo.type = 'sine';
    this._creekLfo.frequency.setValueAtTime(0.65, now);
    this._creekLfoGain = ctx.createGain();
    this._creekLfoGain.gain.setValueAtTime(0.025 * this._ambientVolume, now);
    this._creekLfo.connect(this._creekLfoGain);
    this._creekLfoGain.connect(this._creekHighGain.gain);
    this._creekLfo.start(now);
    this._oscillators.push(this._creekLfo);

    this._creekMixGain = ctx.createGain();
    this._creekMixGain.gain.setValueAtTime(0, now);

    creekLowSrc.connect(this._creekLowFilter);
    this._creekLowFilter.connect(this._creekLowGain);
    this._creekLowGain.connect(this._creekMixGain);

    creekHighSrc.connect(this._creekHighFilter);
    this._creekHighFilter.connect(this._creekHighGain);
    this._creekHighGain.connect(this._creekMixGain);

    if (typeof ctx.createStereoPanner === 'function') {
      this._creekPanner = ctx.createStereoPanner();
      this._creekPanner.pan.setValueAtTime(0, now);
      this._creekMixGain.connect(this._creekPanner);
      this._creekPanner.connect(this._masterGain);
    } else {
      this._creekPanner = null;
      this._creekMixGain.connect(this._masterGain);
    }

    creekLowSrc.start(now);
    creekHighSrc.start(now);
    this._noiseSources.push(creekLowSrc);
    this._noiseSources.push(creekHighSrc);

    // 7. Warm Drivetrain Chain-Mesh Hum & Cadence-Modulated Chain-Ring Whisper (active when pedaling across 7 gears)
    this._drivetrainOsc = ctx.createOscillator();
    this._drivetrainOsc.type = 'triangle';
    this._drivetrainOsc.frequency.setValueAtTime(92, now);
    this._drivetrainFilter = ctx.createBiquadFilter();
    this._drivetrainFilter.type = 'bandpass';
    this._drivetrainFilter.frequency.setValueAtTime(260, now);
    this._drivetrainFilter.Q.setValueAtTime(3.2, now);
    this._drivetrainGain = ctx.createGain();
    this._drivetrainGain.gain.setValueAtTime(0, now);
    this._drivetrainOsc.connect(this._drivetrainFilter);
    this._drivetrainFilter.connect(this._drivetrainGain);
    this._drivetrainGain.connect(this._masterGain);
    this._drivetrainOsc.start(now);
    this._oscillators.push(this._drivetrainOsc);

    // Subtle mechanical chain-ring roller whisper (cadence-modulated bandpass noise)
    const chainSrc = ctx.createBufferSource();
    chainSrc.buffer = this._whiteBuffer;
    chainSrc.loop = true;
    this._drivetrainNoiseFilter = ctx.createBiquadFilter();
    this._drivetrainNoiseFilter.type = 'bandpass';
    this._drivetrainNoiseFilter.frequency.setValueAtTime(2150, now);
    this._drivetrainNoiseFilter.Q.setValueAtTime(3.0, now);
    this._drivetrainNoiseGain = ctx.createGain();
    this._drivetrainNoiseGain.gain.setValueAtTime(0, now);
    chainSrc.connect(this._drivetrainNoiseFilter);
    this._drivetrainNoiseFilter.connect(this._drivetrainNoiseGain);
    this._drivetrainNoiseGain.connect(this._masterGain);
    chainSrc.start(now);
    this._noiseSources.push(chainSrc);
  }

  _bindAutoDisconnect(sourceNode, extraNodes = []) {
    if (!sourceNode) return;
    sourceNode.onended = () => {
      try {
        sourceNode.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
      for (let i = 0; i < extraNodes.length; i++) {
        try {
          extraNodes[i].disconnect();
        } catch {
          // Ignore already-disconnected nodes
        }
      }
    };
  }

  /**
   * Starts seamless looping alpine wind ambience samples once AudioSampleBank is decoded.
   * Guarded so loops are only ever created once per instance.
   */
  _startWindSampleLoops() {
    if (
      this._disposed ||
      this._windLoopsStarted ||
      !this._ctx ||
      !this._masterGain ||
      !this.sampleBank ||
      !this.sampleBank.isReady()
    ) {
      return;
    }
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const lightBuf = this.sampleBank.getBuffer('windLight');
      const heavyBuf = this.sampleBank.getBuffer('windHeavy');
      let startedAny = false;

      if (lightBuf) {
        const lightSrc = ctx.createBufferSource();
        lightSrc.buffer = lightBuf;
        lightSrc.loop = true;
        const lightGain = ctx.createGain();
        lightGain.gain.setValueAtTime(0.06 * this._ambientVolume, now);
        lightSrc.connect(lightGain);
        lightGain.connect(this._masterGain);
        lightSrc.start(now);
        this._windLightSrc = lightSrc;
        this._windLightGain = lightGain;
        this._noiseSources.push(lightSrc);
        startedAny = true;
      }

      if (heavyBuf) {
        const heavySrc = ctx.createBufferSource();
        heavySrc.buffer = heavyBuf;
        heavySrc.loop = true;
        const heavyGain = ctx.createGain();
        heavyGain.gain.setValueAtTime(0, now);
        heavySrc.connect(heavyGain);
        heavyGain.connect(this._masterGain);
        heavySrc.start(now);
        this._windHeavySrc = heavySrc;
        this._windHeavyGain = heavyGain;
        this._noiseSources.push(heavySrc);
        startedAny = true;
      }

      if (startedAny) {
        this._windLoopsStarted = true;
      }
    } catch {
      // Ignore if context is closed or unavailable
    }
  }

  /**
   * Plays a one-shot studio sample or randomized group variant through optional filters/panner.
   * Gracefully returns false if AudioContext is locked, muted, or sample bank is not ready.
   * @param {string} keyOrGroup
   * @param {object} [opts]
   * @param {boolean} [opts.isGroup=false]
   * @param {number} [opts.volume=0.5]
   * @param {number} [opts.rate=1.0]
   * @param {number} [opts.rateJitter=0.08]
   * @param {number} [opts.lowpass=0]
   * @param {number} [opts.highpass=0]
   * @param {number} [opts.pan=0]
   * @param {AudioNode | 'sfx' | 'ambient' | null} [opts.bus=null]
   * @returns {boolean}
   */
  _playSample(keyOrGroup, opts = {}) {
    if (
      this._disposed ||
      !this._ctx ||
      !this._masterGain ||
      !this.sampleBank ||
      !this.sampleBank.isReady() ||
      this._muted ||
      this._suspended ||
      this._ctx.state !== 'running'
    ) {
      return false;
    }

    const {
      isGroup = false,
      volume = 0.5,
      rate = 1.0,
      rateJitter = 0.08,
      lowpass = 0,
      highpass = 0,
      pan = 0,
      bus = null,
    } = opts;

    const busVol = bus === 'ambient' ? this._ambientVolume : this._sfxVolume;
    const finalGain = clamp(Number(volume) || 0, 0, 2.0) * busVol;
    if (finalGain <= 0.001) return false;

    const buffer = isGroup
      ? this.sampleBank.pickVariant(keyOrGroup)
      : this.sampleBank.getBuffer(keyOrGroup);
    if (!buffer) return false;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = buffer;

      const jitter = (Math.random() * 2 - 1) * Math.max(0, Number(rateJitter) || 0);
      const playbackRate = clamp((Number(rate) || 1.0) * (1 + jitter), 0.25, 4.0);
      src.playbackRate.setValueAtTime(playbackRate, now);

      const extraNodes = [];
      let tail = src;

      if (highpass > 0 && typeof ctx.createBiquadFilter === 'function') {
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(clamp(highpass, 20, 18000), now);
        hp.Q.setValueAtTime(0.7, now);
        tail.connect(hp);
        tail = hp;
        extraNodes.push(hp);
      }

      if (lowpass > 0 && typeof ctx.createBiquadFilter === 'function') {
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(clamp(lowpass, 80, 20000), now);
        lp.Q.setValueAtTime(0.7, now);
        tail.connect(lp);
        tail = lp;
        extraNodes.push(lp);
      }

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(finalGain, now);
      tail.connect(gain);
      tail = gain;
      extraNodes.push(gain);

      if (Math.abs(pan) > 0.01 && typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(clamp(pan, -1, 1), now);
        tail.connect(panner);
        tail = panner;
        extraNodes.push(panner);
      }

      const dest = bus && typeof bus === 'object' && typeof bus.connect === 'function'
        ? bus
        : this._masterGain;
      tail.connect(dest);

      this._bindAutoDisconnect(src, extraNodes);
      src.start(now);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Plays a crisp studio UI/event sound effect with subtle procedural fallback
   * if the sample bank is still decoding.
   * @param {'click' | 'confirm' | 'back' | 'toggle' | 'bonus' | 'crash' | 'checkpoint' | 'finish' | 'splitAhead' | 'splitBehind' | 'medalUnlock'} [kind='click']
   */
  playUiSfx(kind = 'click') {
    if (this._disposed || this._muted || this._suspended || this._sfxVolume <= 0.001) return;
    const nowSec = (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.001;
    if (nowSec - this._lastUiSfxTime < 0.03) return;
    this._lastUiSfxTime = nowSec;

    const k = String(kind || 'click').toLowerCase();

    // Competitive split & medal cues using layered AudioSampleBank + subtle harmonic fallback
    if (k === 'splitahead' || k === 'splitbehind' || k === 'medalunlock') {
      const scheduleSample = (key, opts, delayMs) => {
        if (!delayMs || delayMs <= 0) return this._playSample(key, opts);
        const timerId = setTimeout(() => {
          this._uiSfxTimers.delete(timerId);
          if (this._disposed || this._muted || this._suspended || this._sfxVolume <= 0.001) return;
          this._playSample(key, opts);
        }, delayMs);
        this._uiSfxTimers.add(timerId);
        return true;
      };

      const playHarmonicFallback = (freqs, stepSec = 0.06, durationSec = 0.14) => {
        if (!this._ctx || !this._masterGain || this._ctx.state !== 'running') return;
        try {
          const ctx = this._ctx;
          const now = ctx.currentTime;
          freqs.forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'triangle';
            const t0 = now + idx * stepSec;
            osc.frequency.setValueAtTime(freq, t0);
            gain.gain.setValueAtTime(0.001, t0);
            gain.gain.linearRampToValueAtTime(0.075 * this._sfxVolume, t0 + 0.008);
            gain.gain.exponentialRampToValueAtTime(0.001, t0 + durationSec);
            osc.connect(gain);
            gain.connect(this._masterGain);
            this._bindAutoDisconnect(osc, [gain]);
            osc.start(t0);
            osc.stop(t0 + durationSec + 0.02);
          });
        } catch {
          // Ignore audio errors
        }
      };

      if (k === 'splitahead') {
        const primary = this._playSample('checkpointChime', { volume: 0.44, rate: 1.12, rateJitter: 0.0 });
        if (primary) {
          scheduleSample('flowBonus', { volume: 0.36, rate: 1.18, rateJitter: 0.0 }, 55);
          return;
        }
        playHarmonicFallback([659.25, 880, 1174.66], 0.05, 0.14);
        return;
      }

      if (k === 'splitbehind') {
        const primary = this._playSample('checkpointChime', { volume: 0.38, rate: 0.86, rateJitter: 0.0 });
        if (primary) {
          scheduleSample('uiBack', { volume: 0.18, rate: 0.94, rateJitter: 0.0 }, 35);
          return;
        }
        playHarmonicFallback([440, 349.23], 0.055, 0.13);
        return;
      }

      // 'medalunlock'
      const primary = this._playSample('finishChime', { volume: 0.50, rate: 1.0, rateJitter: 0.0 });
      if (primary) {
        scheduleSample('flowBonus', { volume: 0.40, rate: 1.15, rateJitter: 0.0 }, 85);
        scheduleSample('checkpointChime', { volume: 0.38, rate: 1.28, rateJitter: 0.0 }, 170);
        return;
      }
      playHarmonicFallback([523.25, 659.25, 783.99, 1046.5], 0.08, 0.26);
      return;
    }

    const map = {
      click: { key: 'uiClick', vol: 0.36, rate: 1.0, jitter: 0.04, fallbackFreq: 520 },
      confirm: { key: 'uiConfirm', vol: 0.42, rate: 1.0, jitter: 0.02, fallbackFreq: 660 },
      back: { key: 'uiBack', vol: 0.36, rate: 1.0, jitter: 0.03, fallbackFreq: 380 },
      toggle: { key: 'uiToggle', vol: 0.34, rate: 1.0, jitter: 0.04, fallbackFreq: 480 },
      bonus: { key: 'flowBonus', vol: 0.45, rate: 1.0, jitter: 0.03, fallbackFreq: 740 },
      crash: { key: 'crashSting', vol: 0.48, rate: 1.0, jitter: 0.02, fallbackFreq: 180 },
      checkpoint: { key: 'checkpointChime', vol: 0.44, rate: 1.0, jitter: 0.0, fallbackFreq: 587.33 },
      finish: { key: 'finishChime', vol: 0.50, rate: 1.0, jitter: 0.0, fallbackFreq: 783.99 },
    };
    const cfg = map[k] || map.click;

    if (
      this._playSample(cfg.key, {
        volume: cfg.vol,
        rate: cfg.rate,
        rateJitter: cfg.jitter,
      })
    ) {
      return;
    }

    // Subtle procedural fallback while sample bank is still decoding
    if (!this._ctx || !this._masterGain || this._ctx.state !== 'running') return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = k === 'crash' ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(cfg.fallbackFreq, now);
      if (k === 'confirm' || k === 'bonus' || k === 'finish') {
        osc.frequency.exponentialRampToValueAtTime(cfg.fallbackFreq * 1.28, now + 0.065);
      } else if (k === 'back' || k === 'crash') {
        osc.frequency.exponentialRampToValueAtTime(cfg.fallbackFreq * 0.72, now + 0.07);
      }
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.08 * this._sfxVolume, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(gain);
      gain.connect(this._masterGain);
      this._bindAutoDisconnect(osc, [gain]);
      osc.start(now);
      osc.stop(now + 0.11);
    } catch {
      // Ignore audio errors
    }
  }

  /**
   * Returns QA telemetry for the studio AudioSampleBank and AudioContext state.
   */
  getSampleBankStats() {
    const base =
      this.sampleBank && typeof this.sampleBank.getStats === 'function'
        ? this.sampleBank.getStats()
        : { totalCount: 0, decodedCount: 0, failedKeys: [], ready: false, approxBytes: 0 };
    return {
      ...base,
      ctxState: this._ctx ? this._ctx.state : 'uninitialized',
      windLoopsActive: Boolean(this._windLoopsStarted),
    };
  }

  _triggerLandingThud(intensity, pitchMatch01 = 0) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const amp = clamp(intensity, 0.15, 1.0) * this._sfxVolume;
      const cleanMatch = clamp(Number.isFinite(Number(pitchMatch01)) ? Number(pitchMatch01) : 0, 0, 1) > 0.78;
      const rawLevel = clamp(intensity, 0.15, 1.0);
      const surf = this._currentSurface || 'dirt';
      const landGroup =
        surf === 'wood' || surf === 'wallride'
          ? 'woodHit'
          : surf === 'rock' || surf === 'rock_garden'
            ? 'rockHit'
            : 'dirtLand';
      this._playSample(landGroup, {
        isGroup: true,
        volume: clamp(0.42 * rawLevel + 0.12, 0.18, 0.62),
        rate: cleanMatch ? 0.96 : 1.04,
        rateJitter: 0.08,
      });
      this._playSample('softThud', {
        isGroup: true,
        volume: clamp(0.36 * rawLevel + 0.08, 0.14, 0.52),
        rate: cleanMatch ? 0.92 : 1.0,
        rateJitter: 0.07,
        lowpass: cleanMatch ? 420 : 620,
      });
      if (!cleanMatch && rawLevel > 0.35) {
        this._playSample('metalClank', {
          isGroup: true,
          volume: clamp(0.24 * rawLevel, 0.08, 0.34),
          rate: 1.05,
          rateJitter: 0.10,
        });
      }

      // Punchy pitch-drop sine (warmer, tighter rubber-on-dirt punch on clean slope-matched landings)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      if (cleanMatch) {
        osc.frequency.setValueAtTime(70 + amp * 22, now);
        osc.frequency.exponentialRampToValueAtTime(32, now + 0.14);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.44 * amp, now + 0.010);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      } else {
        osc.frequency.setValueAtTime(78 + amp * 28, now);
        osc.frequency.exponentialRampToValueAtTime(28, now + 0.18);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.42 * amp, now + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      }
      osc.connect(gain);
      gain.connect(this._masterGain);
      if (this._reverbSend) gain.connect(this._reverbSend);
      this._bindAutoDisconnect(osc, [gain]);
      osc.start(now);
      osc.stop(now + (cleanMatch ? 0.21 : 0.26));

      // Short low-passed noise burst for tire slap / dirt thump
      if (this._whiteBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const filt = ctx.createBiquadFilter();
        filt.type = 'lowpass';
        if (cleanMatch) {
          filt.frequency.setValueAtTime(260 + amp * 180, now);
          filt.frequency.exponentialRampToValueAtTime(80, now + 0.10);
        } else {
          filt.frequency.setValueAtTime(320 + amp * 260, now);
          filt.frequency.exponentialRampToValueAtTime(95, now + 0.12);
        }
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime((cleanMatch ? 0.26 : 0.28) * amp, now);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + (cleanMatch ? 0.11 : 0.14));
        src.connect(filt);
        filt.connect(nGain);
        nGain.connect(this._masterGain);
        if (this._reverbSend) nGain.connect(this._reverbSend);
        this._bindAutoDisconnect(src, [filt, nGain]);
        src.start(now);
        src.stop(now + (cleanMatch ? 0.13 : 0.16));

        // Harsher metallic chassis rattle/clank on flat or mismatched landings only
        if (!cleanMatch) {
          const rSrc = ctx.createBufferSource();
          rSrc.buffer = this._whiteBuffer;
          const rFilt = ctx.createBiquadFilter();
          rFilt.type = 'bandpass';
          rFilt.frequency.setValueAtTime(1650 + amp * 420, now);
          rFilt.Q.setValueAtTime(4.5, now);
          const rGain = ctx.createGain();
          rGain.gain.setValueAtTime(0.001, now);
          rGain.gain.linearRampToValueAtTime(clamp(0.12 * amp, 0.015, 0.16), now + 0.004);
          rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
          rSrc.connect(rFilt);
          rFilt.connect(rGain);
          rGain.connect(this._masterGain);
          if (this._reverbSend) rGain.connect(this._reverbSend);
          this._bindAutoDisconnect(rSrc, [rFilt, rGain]);
          rSrc.start(now, Math.random() * 1.2, 0.11);
        }
      }
    } catch {
      // Ignore audio errors
    }
  }

  _triggerAirWhoosh(intensity = 0.7) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (!this._whiteBuffer) return;
    if (this._simTimeSec - this._lastWhooshTime < 0.35) return;
    this._lastWhooshTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const level = clamp(Number.isFinite(Number(intensity)) ? Number(intensity) : 0.7, 0.25, 1.0);
      const amp = level * this._sfxVolume;
      this._playSample('clothWhoosh', {
        isGroup: true,
        volume: clamp(0.32 * level + 0.08, 0.14, 0.44),
        rate: 0.95 + Math.random() * 0.23,
        rateJitter: 0.04,
      });

      // Crisp bandpass-filtered wind-slice whoosh (380 Hz -> 1150 Hz, 0.18s envelope)
      const src = ctx.createBufferSource();
      src.buffer = this._whiteBuffer;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(380, now);
      filt.frequency.exponentialRampToValueAtTime(1150, now + 0.14);
      filt.Q.setValueAtTime(2.8, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(clamp(0.22 * amp, 0.03, 0.28), now + 0.035);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

      src.connect(filt);
      filt.connect(gain);
      gain.connect(this._masterGain);
      if (this._reverbSend) gain.connect(this._reverbSend);
      this._bindAutoDisconnect(src, [filt, gain]);
      src.start(now, Math.random() * 1.2, 0.20);
    } catch {
      // Ignore audio errors
    }
  }

  _triggerBottomOutSfx(intensity = 0.7) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastBottomOutTime < 0.28) return;
    this._lastBottomOutTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const level = clamp(Number.isFinite(Number(intensity)) ? Number(intensity) : 0.7, 0.2, 1.2);
      const amp = level * this._sfxVolume;
      this._playSample('metalClank', {
        isGroup: true,
        volume: clamp(0.32 * level, 0.10, 0.44),
        rate: 0.96,
        rateJitter: 0.08,
      });
      this._playSample('softThud', {
        isGroup: true,
        volume: clamp(0.28 * level, 0.08, 0.38),
        rate: 0.90,
        rateJitter: 0.06,
        lowpass: 480,
      });

      // 1. Deep rubber-bumper sub-thud (92 Hz -> 42 Hz over 0.14s)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(92, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(clamp(0.32 * amp, 0.05, 0.44), now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(this._masterGain);
      if (this._reverbSend) gain.connect(this._reverbSend);
      this._bindAutoDisconnect(osc, [gain]);
      osc.start(now);
      osc.stop(now + 0.18);

      // 2. Crisp hydraulic air-cartridge compression hiss (bandpass 2200 Hz, Q = 1.6, 0.12s decay)
      if (this._whiteBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.setValueAtTime(2200, now);
        filt.Q.setValueAtTime(1.6, now);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(clamp(0.18 * amp, 0.03, 0.26), now + 0.005);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
        src.connect(filt);
        filt.connect(nGain);
        nGain.connect(this._masterGain);
        if (this._reverbSend) nGain.connect(this._reverbSend);
        this._bindAutoDisconnect(src, [filt, nGain]);
        src.start(now, Math.random() * 1.2, 0.13);
      }
    } catch {
      // Ignore audio errors
    }
  }

  _triggerChainSlap(intensity = 0.6) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastChainSlapTime < 0.085) return;
    this._lastChainSlapTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const level = clamp(Number.isFinite(Number(intensity)) ? Number(intensity) : 0.6, 0, 1);
      // Low tasteful volume 0.04–0.10 scaled by intensity & sfxVolume
      const peakVol = lerp(0.04, 0.10, level) * this._sfxVolume;

      // Metallic chain-stay / derailleur clatter resonant ping
      const osc = ctx.createOscillator();
      const filt = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const baseFreq = 3200 + Math.random() * 1600;
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.68, now + 0.032);
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(3200 + Math.random() * 1600, now);
      filt.Q.setValueAtTime(4.5, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peakVol, now + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
      osc.connect(filt);
      filt.connect(gain);
      gain.connect(this._masterGain);
      if (this._reverbSend) gain.connect(this._reverbSend);
      this._bindAutoDisconnect(osc, [filt, gain]);
      osc.start(now);
      osc.stop(now + 0.04);

      // Tiny crisp metallic noise click (bandpass 3200–4800 Hz, 0.035s decay)
      if (this._whiteBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const nFilt = ctx.createBiquadFilter();
        nFilt.type = 'bandpass';
        nFilt.frequency.setValueAtTime(3200 + Math.random() * 1600, now);
        nFilt.Q.setValueAtTime(3.8, now);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(peakVol * 0.85, now + 0.0015);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
        src.connect(nFilt);
        nFilt.connect(nGain);
        nGain.connect(this._masterGain);
        if (this._reverbSend) nGain.connect(this._reverbSend);
        this._bindAutoDisconnect(src, [nFilt, nGain]);
        src.start(now, Math.random() * 1.4, 0.04);
      }
    } catch {
      // Ignore audio errors
    }
  }

  _triggerCounterPumpChime() {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastCounterPumpTime < 0.25) return;
    this._lastCounterPumpTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const sfx = this._sfxVolume;
      this._playSample('flowBonus', {
        volume: 0.24,
        rate: 1.04,
        rateJitter: 0.04,
      });

      // Subtle upward harmonic click confirming clean landing absorption
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.085);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.068 * sfx, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(gain);
      gain.connect(this._masterGain);
      this._bindAutoDisconnect(osc, [gain]);
      osc.start(now);
      osc.stop(now + 0.16);

      // Soft airy upward whoosh
      if (this._whiteBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.setValueAtTime(1400, now);
        filt.frequency.exponentialRampToValueAtTime(3200, now + 0.09);
        filt.Q.setValueAtTime(2.4, now);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(0.055 * sfx, now + 0.01);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        src.connect(filt);
        filt.connect(nGain);
        nGain.connect(this._masterGain);
        this._bindAutoDisconnect(src, [filt, nGain]);
        src.start(now, Math.random() * 1.2, 0.12);
      }
    } catch {
      // Ignore audio errors
    }
  }

  /**
   * v36 Heavy suspension casing / bump-stop clunk + short hydraulic damper whistle.
   * Safe no-op if AudioContext is suspended/muted, with 0.18s cooldown.
   * @param {number} [intensity=0.9]
   */
  _triggerCasingClunk(intensity = 0.9) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastCasingEventTime < 0.18) return;
    this._lastCasingEventTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const level = clamp(Number.isFinite(Number(intensity)) ? Number(intensity) : 0.9, 0.35, 1.3);
      const amp = level * this._sfxVolume;

      this._playSample('metalClank', {
        isGroup: true,
        volume: clamp(0.46 * level, 0.18, 0.58),
        rate: 0.84,
        rateJitter: 0.06,
        lowpass: 1950,
      });
      this._playSample('softThud', {
        isGroup: true,
        volume: clamp(0.42 * level, 0.16, 0.54),
        rate: 0.82,
        rateJitter: 0.05,
        lowpass: 420,
      });

      // 1. Heavy metallic bump-stop clunk (deep pitch-drop + dull metallic body)
      const bodyOsc = ctx.createOscillator();
      const bodyGain = ctx.createGain();
      bodyOsc.type = 'triangle';
      bodyOsc.frequency.setValueAtTime(118 + level * 18, now);
      bodyOsc.frequency.exponentialRampToValueAtTime(34, now + 0.18);
      bodyGain.gain.setValueAtTime(0.001, now);
      bodyGain.gain.linearRampToValueAtTime(clamp(0.48 * amp, 0.08, 0.58), now + 0.006);
      bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      bodyOsc.connect(bodyGain);
      bodyGain.connect(this._masterGain);
      if (this._reverbSend) bodyGain.connect(this._reverbSend);
      this._bindAutoDisconnect(bodyOsc, [bodyGain]);
      bodyOsc.start(now);
      bodyOsc.stop(now + 0.24);

      const clunkOsc = ctx.createOscillator();
      const clunkFilt = ctx.createBiquadFilter();
      const clunkGain = ctx.createGain();
      clunkOsc.type = 'sawtooth';
      clunkOsc.frequency.setValueAtTime(420, now);
      clunkOsc.frequency.exponentialRampToValueAtTime(155, now + 0.065);
      clunkFilt.type = 'bandpass';
      clunkFilt.frequency.setValueAtTime(640, now);
      clunkFilt.Q.setValueAtTime(3.2, now);
      clunkGain.gain.setValueAtTime(0.001, now);
      clunkGain.gain.linearRampToValueAtTime(clamp(0.22 * amp, 0.04, 0.28), now + 0.003);
      clunkGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      clunkOsc.connect(clunkFilt);
      clunkFilt.connect(clunkGain);
      clunkGain.connect(this._masterGain);
      if (this._reverbSend) clunkGain.connect(this._reverbSend);
      this._bindAutoDisconnect(clunkOsc, [clunkFilt, clunkGain]);
      clunkOsc.start(now);
      clunkOsc.stop(now + 0.09);

      // 2. Short hydraulic damper blow-off whistle (swept bandpass noise)
      if (this._whiteBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.setValueAtTime(2850, now + 0.012);
        filt.frequency.exponentialRampToValueAtTime(1350, now + 0.14);
        filt.Q.setValueAtTime(4.2, now + 0.012);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.0001, now + 0.012);
        nGain.gain.linearRampToValueAtTime(clamp(0.24 * amp, 0.04, 0.30), now + 0.022);
        nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.155);
        src.connect(filt);
        filt.connect(nGain);
        nGain.connect(this._masterGain);
        if (this._reverbSend) nGain.connect(this._reverbSend);
        this._bindAutoDisconnect(src, [filt, nGain]);
        src.start(now + 0.012, Math.random() * 1.1, 0.16);
      }
    } catch {
      // Ignore audio errors
    }
  }

  /**
   * v36 Clean, warm, satisfying muted rubber-on-dirt thump for clean slope-matched landings.
   * @param {number} [intensity=0.65]
   */
  _triggerCleanLandingThump(intensity = 0.65) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const level = clamp(Number.isFinite(Number(intensity)) ? Number(intensity) : 0.65, 0.25, 1.0);
      const amp = level * this._sfxVolume;

      this._playSample('softThud', {
        isGroup: true,
        volume: clamp(0.36 * level + 0.08, 0.16, 0.48),
        rate: 0.90,
        rateJitter: 0.04,
        lowpass: 340,
      });

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(84 + level * 14, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.11);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(clamp(0.34 * amp, 0.06, 0.42), now + 0.009);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.145);
      osc.connect(gain);
      gain.connect(this._masterGain);
      if (this._reverbSend) gain.connect(this._reverbSend);
      this._bindAutoDisconnect(osc, [gain]);
      osc.start(now);
      osc.stop(now + 0.16);
    } catch {
      // Ignore audio errors
    }
  }

  /**
   * v36 Wet wooden click / rubber slip slap across wet roots (0.14s cooldown).
   * @param {number} [slip01=0.5]
   */
  _triggerWetRootSlap(slip01 = 0.5) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastWetRootSlapTime < 0.14) return;
    this._lastWetRootSlapTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const slip = clamp(Number.isFinite(Number(slip01)) ? Number(slip01) : 0.5, 0.25, 1.0);
      const amp = slip * this._sfxVolume;
      const pitchJitter = 0.90 + Math.random() * 0.22;

      this._playSample('woodHit', {
        isGroup: true,
        volume: clamp(0.24 * slip + 0.06, 0.10, 0.34),
        rate: 1.12 * pitchJitter,
        rateJitter: 0.06,
        lowpass: 1900,
      });

      // 1. Wet hollow wooden root click/knock
      const woodOsc = ctx.createOscillator();
      const woodFilt = ctx.createBiquadFilter();
      const woodGain = ctx.createGain();
      woodOsc.type = 'triangle';
      woodOsc.frequency.setValueAtTime(310 * pitchJitter, now);
      woodOsc.frequency.exponentialRampToValueAtTime(125 * pitchJitter, now + 0.048);
      woodFilt.type = 'bandpass';
      woodFilt.frequency.setValueAtTime(560 * pitchJitter, now);
      woodFilt.Q.setValueAtTime(3.6, now);
      woodGain.gain.setValueAtTime(0.001, now);
      woodGain.gain.linearRampToValueAtTime(clamp(0.18 * amp, 0.03, 0.22), now + 0.003);
      woodGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      woodOsc.connect(woodFilt);
      woodFilt.connect(woodGain);
      woodGain.connect(this._masterGain);
      if (this._reverbSend) woodGain.connect(this._reverbSend);
      this._bindAutoDisconnect(woodOsc, [woodFilt, woodGain]);
      woodOsc.start(now);
      woodOsc.stop(now + 0.068);

      // 2. Slick wet-rubber sideways skid chirp
      if (this._whiteBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.setValueAtTime(1550 * pitchJitter, now);
        filt.frequency.exponentialRampToValueAtTime(3250 * pitchJitter, now + 0.038);
        filt.frequency.exponentialRampToValueAtTime(1180 * pitchJitter, now + 0.105);
        filt.Q.setValueAtTime(3.4, now);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(clamp(0.16 * amp, 0.025, 0.20), now + 0.006);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        src.connect(filt);
        filt.connect(nGain);
        nGain.connect(this._masterGain);
        this._bindAutoDisconnect(src, [filt, nGain]);
        src.start(now, Math.random() * 1.2, 0.12);
      }
    } catch {
      // Ignore audio errors
    }
  }

  /**
   * v36 Short, confident tactile audio marker when entering the A-LINE split.
   */
  _triggerALineChoiceSfx() {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastSplitChoiceTime < 0.20) return;
    this._lastSplitChoiceTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const sfx = this._sfxVolume;

      this._playSample('uiConfirm', {
        volume: 0.30,
        rate: 1.08,
        rateJitter: 0.0,
      });

      // Crisp two-step rising tactile click (fifth interval: D5 -> A5)
      const freqs = [587.33, 880.0];
      for (let i = 0; i < freqs.length; i++) {
        const t0 = now + i * 0.048;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freqs[i], t0);
        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.linearRampToValueAtTime((i === 0 ? 0.085 : 0.11) * sfx, t0 + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + (i === 0 ? 0.065 : 0.12));
        osc.connect(gain);
        gain.connect(this._masterGain);
        this._bindAutoDisconnect(osc, [gain]);
        osc.start(t0);
        osc.stop(t0 + (i === 0 ? 0.075 : 0.135));
      }
    } catch {
      // Ignore audio errors
    }
  }

  _triggerObstacleHitSfx(kind = 'rock', severity = 'scrape', speedNorm = 0.8) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastObstacleHitTime < 0.09) return;
    this._lastObstacleHitTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const sfx = this._sfxVolume * clamp(speedNorm, 0.5, 1.25);
      const isCrash = severity === 'crash';
      const isWood = kind === 'wood' || kind === 'tree' || kind === 'stump' || kind === 'log' || kind === 'post';

      this._playSample(isCrash ? 'softThud' : 'metalClank', {
        isGroup: true,
        volume: isCrash ? 0.46 : 0.24,
        rate: isWood ? 0.88 : 1.04,
        rateJitter: 0.09,
        lowpass: isCrash ? 720 : 2200,
      });

      // Body thud (heavier & deeper for crash / wood)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = isCrash ? 'sine' : 'triangle';
      const startF = isCrash ? (isWood ? 145 : 122) : (isWood ? 240 : 320);
      const endF = isCrash ? 32 : 78;
      osc.frequency.setValueAtTime(startF, now);
      osc.frequency.exponentialRampToValueAtTime(endF, now + (isCrash ? 0.22 : 0.085));
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime((isCrash ? 0.44 : 0.20) * sfx, now + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (isCrash ? 0.26 : 0.11));
      osc.connect(gain);
      gain.connect(this._masterGain);
      if (this._reverbSend) gain.connect(this._reverbSend);
      this._bindAutoDisconnect(osc, [gain]);
      osc.start(now);
      osc.stop(now + (isCrash ? 0.28 : 0.12));

      // Crisp scrape / clack noise transient
      if (this._whiteBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.setValueAtTime(isWood ? 980 : 1850, now);
        filt.frequency.exponentialRampToValueAtTime(isWood ? 360 : 620, now + (isCrash ? 0.19 : 0.08));
        filt.Q.setValueAtTime(isCrash ? 1.4 : 2.6, now);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime((isCrash ? 0.30 : 0.16) * sfx, now + 0.004);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + (isCrash ? 0.22 : 0.095));
        src.connect(filt);
        filt.connect(nGain);
        nGain.connect(this._masterGain);
        if (this._reverbSend) nGain.connect(this._reverbSend);
        this._bindAutoDisconnect(src, [filt, nGain]);
        src.start(now, Math.random() * 1.2, isCrash ? 0.24 : 0.11);
      }
    } catch {
      // Ignore audio errors
    }
  }

  _triggerPumpBoostSfx(gainKmh = 4, intensity = 0.8) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastPumpBoostTime < 0.16) return;
    this._lastPumpBoostTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const sfx = this._sfxVolume * clamp(intensity, 0.45, 1.2);
      const pitchScale = clamp(1 + (gainKmh - 3) * 0.025, 0.92, 1.24);

      // 1. Tactile suspension rebound snap
      const snapOsc = ctx.createOscillator();
      const snapGain = ctx.createGain();
      snapOsc.type = 'triangle';
      snapOsc.frequency.setValueAtTime(160 * pitchScale, now);
      snapOsc.frequency.exponentialRampToValueAtTime(340 * pitchScale, now + 0.055);
      snapOsc.frequency.exponentialRampToValueAtTime(110, now + 0.13);
      snapGain.gain.setValueAtTime(0.001, now);
      snapGain.gain.linearRampToValueAtTime(0.14 * sfx, now + 0.006);
      snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      snapOsc.connect(snapGain);
      snapGain.connect(this._masterGain);
      this._bindAutoDisconnect(snapOsc, [snapGain]);
      snapOsc.start(now);
      snapOsc.stop(now + 0.16);

      // 2. Crisp rising acceleration whoosh
      if (this._whiteBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.setValueAtTime(680 * pitchScale, now);
        filt.frequency.exponentialRampToValueAtTime(2850 * pitchScale, now + 0.14);
        filt.Q.setValueAtTime(2.0, now);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(0.13 * sfx, now + 0.022);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        src.connect(filt);
        filt.connect(nGain);
        nGain.connect(this._masterGain);
        if (this._reverbSend) nGain.connect(this._reverbSend);
        this._bindAutoDisconnect(src, [filt, nGain]);
        src.start(now, Math.random() * 1.1, 0.2);
      }
    } catch {
      // Ignore audio errors
    }
  }

  _triggerGearShiftClunk(newGear = 1, isUpshift = true) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastShiftTime < 0.12) return;
    this._lastShiftTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const sfx = this._sfxVolume;
      const gearPitch = 1 + (clamp(newGear, 1, 7) - 1) * 0.06;
      if (this._simTimeSec - this._lastGearClickTime >= 0.35) {
        this._lastGearClickTime = this._simTimeSec;
        this._playSample('gearClick', {
          isGroup: true,
          volume: 0.28,
          rate: isUpshift ? 1.0 + (newGear - 1) * 0.03 : 0.94 + (newGear - 1) * 0.025,
          rateJitter: 0.06,
        });
      }

      // 1. Low-mid mechanical derailleur engagement clunk
      const osc = ctx.createOscillator();
      const filt = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const startFreq = (isUpshift ? 360 : 440) * gearPitch;
      const endFreq = (isUpshift ? 135 : 165) * gearPitch;
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.038);
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(isUpshift ? 680 : 820, now);
      filt.Q.setValueAtTime(2.0, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.092 * sfx, now + 0.0025);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.044);
      osc.connect(filt);
      filt.connect(gain);
      gain.connect(this._masterGain);
      if (this._reverbSend) gain.connect(this._reverbSend);
      this._bindAutoDisconnect(osc, [filt, gain]);
      osc.start(now);
      osc.stop(now + 0.05);

      // 2. Crisp ratchet snap click (chain jumping cassette cog)
      if (this._whiteBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const nFilt = ctx.createBiquadFilter();
        nFilt.type = 'bandpass';
        nFilt.frequency.setValueAtTime(3400 + clamp(newGear, 1, 7) * 220, now);
        nFilt.Q.setValueAtTime(3.2, now);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(0.075 * sfx, now + 0.0015);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.022);
        src.connect(nFilt);
        nFilt.connect(nGain);
        nGain.connect(this._masterGain);
        if (this._reverbSend) nGain.connect(this._reverbSend);
        this._bindAutoDisconnect(src, [nFilt, nGain]);
        src.start(now, Math.random() * 1.4, 0.028);
      }
    } catch {
      // Ignore audio errors
    }
  }

  _triggerCrashThud() {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const sfx = this._sfxVolume;
      this._playSample('softThud', {
        isGroup: true,
        volume: 0.52,
        rate: 0.90,
        rateJitter: 0.08,
        lowpass: 650,
      });
      this._playSample('metalClank', {
        isGroup: true,
        volume: 0.44,
        rate: 0.98,
        rateJitter: 0.12,
      });
      this._playSample('dirtLand', {
        isGroup: true,
        volume: 0.50,
        rate: 0.92,
        rateJitter: 0.08,
      });

      // Heavy body/bike ground impact sub-thump
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(102, now);
      osc.frequency.exponentialRampToValueAtTime(22, now + 0.28);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.55 * sfx, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      osc.connect(gain);
      gain.connect(this._masterGain);
      if (this._reverbSend) gain.connect(this._reverbSend);
      this._bindAutoDisconnect(osc, [gain]);
      osc.start(now);
      osc.stop(now + 0.36);

      // Gravel skid & crunch burst
      if (this._whiteBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const filt = ctx.createBiquadFilter();
        filt.type = 'lowpass';
        filt.frequency.setValueAtTime(1400, now);
        filt.frequency.exponentialRampToValueAtTime(180, now + 0.26);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.42 * sfx, now);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
        src.connect(filt);
        filt.connect(nGain);
        nGain.connect(this._masterGain);
        if (this._reverbSend) nGain.connect(this._reverbSend);
        this._bindAutoDisconnect(src, [filt, nGain]);
        src.start(now);
        src.stop(now + 0.32);
      }

      // Metallic handlebar / frame clatter
      const clang = ctx.createOscillator();
      const cFilt = ctx.createBiquadFilter();
      const cGain = ctx.createGain();
      clang.type = 'triangle';
      clang.frequency.setValueAtTime(920, now + 0.015);
      clang.frequency.exponentialRampToValueAtTime(340, now + 0.14);
      cFilt.type = 'bandpass';
      cFilt.frequency.setValueAtTime(1450, now + 0.015);
      cFilt.Q.setValueAtTime(3.2, now + 0.015);
      cGain.gain.setValueAtTime(0.001, now + 0.015);
      cGain.gain.linearRampToValueAtTime(0.16 * sfx, now + 0.022);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      clang.connect(cFilt);
      cFilt.connect(cGain);
      cGain.connect(this._masterGain);
      if (this._reverbSend) cGain.connect(this._reverbSend);
      this._bindAutoDisconnect(clang, [cFilt, cGain]);
      clang.start(now + 0.015);
      clang.stop(now + 0.18);
    } catch {
      // Ignore audio errors
    }
  }

  _triggerChime(isFinish = false) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastChimeTime < 0.35) return;
    this._lastChimeTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const sfx = this._sfxVolume;
      this._playSample(isFinish ? 'finishChime' : 'checkpointChime', {
        volume: isFinish ? 0.50 : 0.42,
        rate: 1.0,
        rateJitter: 0.0,
      });
      const notes = isFinish ? [523.25, 659.25, 783.99, 1046.5] : [587.33, 739.99, 880.0];
      notes.forEach((freq, idx) => {
        const t = now + idx * (isFinish ? 0.08 : 0.055);
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.11 * sfx, t + 0.014);
        gain.gain.exponentialRampToValueAtTime(0.001, t + (isFinish ? 0.55 : 0.32));
        osc.connect(gain);
        gain.connect(this._masterGain);
        this._bindAutoDisconnect(osc, [gain]);
        osc.start(t);
        osc.stop(t + (isFinish ? 0.58 : 0.35));
      });
    } catch {
      // Ignore audio errors
    }
  }

  _triggerCalloutTick(kind = 'default') {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastCalloutTickTime < 0.18) return;
    this._lastCalloutTickTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const sfx = this._sfxVolume;

      // Subtle distinct pitch/filter feel per callout category (no arcade major chord)
      let startFreq = 185;
      let endFreq = 82;
      let whooshFreq = 1650;
      let thumpVol = 0.12;
      let whooshVol = 0.065;
      if (kind === 'warn') {
        startFreq = 128;
        endFreq = 46;
        whooshFreq = 780;
        thumpVol = 0.145;
        whooshVol = 0.045;
      } else if (kind === 'proline') {
        startFreq = 248;
        endFreq = 112;
        whooshFreq = 2350;
        thumpVol = 0.135;
        whooshVol = 0.08;
      } else if (kind === 'whip' || kind === 'clean' || kind === 'stomped') {
        startFreq = 225;
        endFreq = 98;
        whooshFreq = 2150;
        thumpVol = 0.135;
        whooshVol = 0.075;
      } else if (kind === 'manual') {
        startFreq = 210;
        endFreq = 96;
        whooshFreq = 1980;
        thumpVol = 0.12;
        whooshVol = 0.072;
      } else if (kind === 'berm') {
        startFreq = 195;
        endFreq = 88;
        whooshFreq = 1780;
        thumpVol = 0.12;
        whooshVol = 0.075;
      } else if (kind === 'drop' || kind === 'rock') {
        startFreq = 148;
        endFreq = 62;
        whooshFreq = 1180;
        thumpVol = 0.15;
        whooshVol = 0.06;
      } else if (kind === 'wallride' || kind === 'drift' || kind === 'pump') {
        startFreq = 168;
        endFreq = 74;
        whooshFreq = 1420;
        thumpVol = 0.115;
        whooshVol = 0.08;
      }

      // Low-mid tactile percussive thump
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.075);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(thumpVol * sfx, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
      osc.connect(gain);
      gain.connect(this._masterGain);
      this._bindAutoDisconnect(osc, [gain]);
      osc.start(now);
      osc.stop(now + 0.095);

      // Crisp short air-whoosh tick
      if (this._whiteBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.setValueAtTime(whooshFreq, now);
        filt.frequency.exponentialRampToValueAtTime(Math.max(480, whooshFreq * 0.45), now + 0.065);
        filt.Q.setValueAtTime(2.2, now);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(whooshVol * sfx, now + 0.008);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.072);
        src.connect(filt);
        filt.connect(nGain);
        nGain.connect(this._masterGain);
        this._bindAutoDisconnect(src, [filt, nGain]);
        src.start(now, Math.random() * 1.2, 0.082);
      }
    } catch {
      // Ignore audio errors
    }
  }

  /**
   * Synthesizes a crisp procedural vinyl-tape SNAP + RIP + high-frequency plastic
   * flutter tail when tearing through course boundary ribbon tape. Pitch-randomized
   * per call so repeated or consecutive tears sound organic. Routed through _sfxVolume
   * and valley reverb, with onended disconnect cleanup on every node.
   * @param {number} [speedKmh=45]
   */
  triggerTapeTear(speedKmh = 45) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastTapeTearTime < 0.09) return;
    this._lastTapeTearTime = this._simTimeSec;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const spd = Number.isFinite(Number(speedKmh)) ? Math.max(0, Number(speedKmh)) : 45;
      const speedScale = clamp(spd / 60, 0.55, 1.35);
      const amp = this._sfxVolume * speedScale;
      // Organic per-tear pitch randomization (~±14%)
      const pitchVar = 0.86 + Math.random() * 0.28;

      // 1. Sharp initial tensile SNAP transient (body + crisp upper harmonic click)
      const snapOsc = ctx.createOscillator();
      const snapFilt = ctx.createBiquadFilter();
      const snapGain = ctx.createGain();
      snapOsc.type = 'triangle';
      const snapStart = (2350 + Math.random() * 480) * pitchVar;
      snapOsc.frequency.setValueAtTime(snapStart, now);
      snapOsc.frequency.exponentialRampToValueAtTime(480 * pitchVar, now + 0.022);
      snapFilt.type = 'bandpass';
      snapFilt.frequency.setValueAtTime(3250 * pitchVar, now);
      snapFilt.Q.setValueAtTime(3.6, now);
      snapGain.gain.setValueAtTime(0.001, now);
      snapGain.gain.linearRampToValueAtTime(0.28 * amp, now + 0.0015);
      snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
      snapOsc.connect(snapFilt);
      snapFilt.connect(snapGain);
      snapGain.connect(this._masterGain);
      if (this._reverbSend) snapGain.connect(this._reverbSend);
      this._bindAutoDisconnect(snapOsc, [snapFilt, snapGain]);
      snapOsc.start(now);
      snapOsc.stop(now + 0.032);

      // 1b. Crisp tensile click harmonic for the exact instant the vinyl splits
      const clickOsc = ctx.createOscillator();
      const clickGain = ctx.createGain();
      clickOsc.type = 'sawtooth';
      clickOsc.frequency.setValueAtTime((4400 + Math.random() * 900) * pitchVar, now);
      clickOsc.frequency.exponentialRampToValueAtTime(1400 * pitchVar, now + 0.011);
      clickGain.gain.setValueAtTime(0.001, now);
      clickGain.gain.linearRampToValueAtTime(0.11 * amp, now + 0.001);
      clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.014);
      clickOsc.connect(clickGain);
      clickGain.connect(this._masterGain);
      this._bindAutoDisconnect(clickOsc, [clickGain]);
      clickOsc.start(now);
      clickOsc.stop(now + 0.017);

      // 2. Crisp high-pass filtered noise RIP burst (~0.13s plastic tear)
      if (this._whiteBuffer) {
        const ripSrc = ctx.createBufferSource();
        ripSrc.buffer = this._whiteBuffer;
        const hpFilt = ctx.createBiquadFilter();
        hpFilt.type = 'highpass';
        hpFilt.frequency.setValueAtTime((1850 + Math.random() * 320) * pitchVar, now);
        hpFilt.frequency.exponentialRampToValueAtTime(4600 * pitchVar, now + 0.12);
        hpFilt.Q.setValueAtTime(1.7, now);

        const bpFilt = ctx.createBiquadFilter();
        bpFilt.type = 'bandpass';
        bpFilt.frequency.setValueAtTime(3600 * pitchVar, now);
        bpFilt.frequency.exponentialRampToValueAtTime(5600 * pitchVar, now + 0.11);
        bpFilt.Q.setValueAtTime(2.0, now);

        const ripGain = ctx.createGain();
        ripGain.gain.setValueAtTime(0.001, now);
        ripGain.gain.linearRampToValueAtTime(0.32 * amp, now + 0.003);
        ripGain.gain.linearRampToValueAtTime(0.15 * amp, now + 0.032);
        ripGain.gain.linearRampToValueAtTime(0.24 * amp, now + 0.06);
        ripGain.gain.exponentialRampToValueAtTime(0.001, now + 0.135);

        ripSrc.connect(hpFilt);
        hpFilt.connect(bpFilt);
        bpFilt.connect(ripGain);
        ripGain.connect(this._masterGain);
        if (this._reverbSend) ripGain.connect(this._reverbSend);
        this._bindAutoDisconnect(ripSrc, [hpFilt, bpFilt, ripGain]);
        ripSrc.start(now, Math.random() * 1.2, 0.14);

        // 3. High-frequency plastic flutter tail (loose ribbon whipping in airflow)
        const flutterSrc = ctx.createBufferSource();
        flutterSrc.buffer = this._whiteBuffer;
        const fFilt = ctx.createBiquadFilter();
        fFilt.type = 'bandpass';
        fFilt.frequency.setValueAtTime((5200 + Math.random() * 1200) * pitchVar, now + 0.032);
        fFilt.frequency.exponentialRampToValueAtTime(3100 * pitchVar, now + 0.21);
        fFilt.Q.setValueAtTime(2.8, now + 0.032);

        const fGain = ctx.createGain();
        fGain.gain.setValueAtTime(0.0001, now + 0.032);
        // Rapid plastic whip flutter envelope peaks
        fGain.gain.linearRampToValueAtTime(0.14 * amp, now + 0.052);
        fGain.gain.linearRampToValueAtTime(0.035 * amp, now + 0.074);
        fGain.gain.linearRampToValueAtTime(0.11 * amp, now + 0.098);
        fGain.gain.linearRampToValueAtTime(0.025 * amp, now + 0.125);
        fGain.gain.linearRampToValueAtTime(0.075 * amp, now + 0.152);
        fGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.215);

        flutterSrc.connect(fFilt);
        fFilt.connect(fGain);
        fGain.connect(this._masterGain);
        if (this._reverbSend) fGain.connect(this._reverbSend);
        this._bindAutoDisconnect(flutterSrc, [fFilt, fGain]);
        flutterSrc.start(now + 0.032, Math.random() * 1.1, 0.19);
      }
    } catch {
      // Ignore audio errors
    }
  }

  /**
   * Procedural low-mid damped dirt/armor thump for ragdoll body impacts.
   * Safe no-op if audio is not unlocked/running, with a 0.08s sim-time cooldown.
   * @param {number} [intensity=0.7]
   */
  triggerBodyThud(intensity = 0.7) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastBodyThudTime < 0.08) return;
    this._lastBodyThudTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const level = clamp(Number.isFinite(Number(intensity)) ? Number(intensity) : 0.7, 0.1, 1.0);
      const amp = level * this._sfxVolume;
      const pitchJitter = 0.92 + Math.random() * 0.16;
      this._playSample('softThud', {
        isGroup: true,
        volume: clamp(0.42 * level, 0.12, 0.50),
        rate: 0.92,
        rateJitter: 0.09,
        lowpass: 620,
      });
      this._playSample('dirtLand', {
        isGroup: true,
        volume: clamp(0.32 * level, 0.08, 0.38),
        rate: 0.95,
        rateJitter: 0.09,
      });

      // 1. Damped body/armor pitch-drop sine (55–125 Hz range)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const startFreq = clamp((88 + level * 32) * pitchJitter, 72, 125);
      const endFreq = clamp(55 * pitchJitter, 42, 68);
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.14);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.36 * amp, now + 0.009);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      osc.connect(gain);
      gain.connect(this._masterGain);
      if (this._reverbSend) gain.connect(this._reverbSend);
      this._bindAutoDisconnect(osc, [gain]);
      osc.start(now);
      osc.stop(now + 0.21);

      // 2. Filtered dirt/armor noise burst (280–650 Hz)
      if (this._whiteBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        const burstFreq = clamp((320 + level * 310) * pitchJitter, 280, 650);
        filt.frequency.setValueAtTime(burstFreq, now);
        filt.frequency.exponentialRampToValueAtTime(Math.max(220, burstFreq * 0.55), now + 0.12);
        filt.Q.setValueAtTime(1.25, now);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(0.24 * amp, now + 0.005);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        src.connect(filt);
        filt.connect(nGain);
        nGain.connect(this._masterGain);
        if (this._reverbSend) nGain.connect(this._reverbSend);
        this._bindAutoDisconnect(src, [filt, nGain]);
        src.start(now, Math.random() * 1.2, 0.16);
      }
    } catch {
      // Ignore audio errors
    }
  }

  /**
   * Procedural metallic frame/spokes/disc-rotor clatter for ragdoll bike impacts.
   * Safe no-op if audio is not unlocked/running, with a 0.08s sim-time cooldown.
   * @param {number} [intensity=0.7]
   */
  triggerBikeClatter(intensity = 0.7) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (this._simTimeSec - this._lastBikeClatterTime < 0.08) return;
    this._lastBikeClatterTime = this._simTimeSec;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const level = clamp(Number.isFinite(Number(intensity)) ? Number(intensity) : 0.7, 0.1, 1.0);
      const amp = level * this._sfxVolume;
      const pitchVar = 0.88 + Math.random() * 0.24;
      this._playSample('metalClank', {
        isGroup: true,
        volume: clamp(0.40 * level, 0.10, 0.48),
        rate: 1.02,
        rateJitter: 0.12,
      });

      // 1. Resonant metallic bandpass noise burst (850–2600 Hz)
      if (this._whiteBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        const fStart = clamp((1350 + level * 950) * pitchVar, 850, 2600);
        const fEnd = clamp(fStart * 0.68, 850, 2200);
        filt.frequency.setValueAtTime(fStart, now);
        filt.frequency.exponentialRampToValueAtTime(fEnd, now + 0.13);
        filt.Q.setValueAtTime(3.8, now);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(0.22 * amp, now + 0.003);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        src.connect(filt);
        filt.connect(nGain);
        nGain.connect(this._masterGain);
        if (this._reverbSend) nGain.connect(this._reverbSend);
        this._bindAutoDisconnect(src, [filt, nGain]);
        src.start(now, Math.random() * 1.2, 0.17);
      }

      // 2. Short metallic disc-rotor / spoke ring ping
      const ringOsc = ctx.createOscillator();
      const ringFilt = ctx.createBiquadFilter();
      const ringGain = ctx.createGain();
      ringOsc.type = 'triangle';
      const ringFreq = clamp((1480 + level * 680) * pitchVar, 950, 2550);
      ringOsc.frequency.setValueAtTime(ringFreq, now);
      ringOsc.frequency.exponentialRampToValueAtTime(ringFreq * 0.72, now + 0.16);
      ringFilt.type = 'bandpass';
      ringFilt.frequency.setValueAtTime(ringFreq * 1.05, now);
      ringFilt.Q.setValueAtTime(7.5, now);
      ringGain.gain.setValueAtTime(0.001, now);
      ringGain.gain.linearRampToValueAtTime(0.11 * amp, now + 0.004);
      ringGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      ringOsc.connect(ringFilt);
      ringFilt.connect(ringGain);
      ringGain.connect(this._masterGain);
      if (this._reverbSend) ringGain.connect(this._reverbSend);
      this._bindAutoDisconnect(ringOsc, [ringFilt, ringGain]);
      ringOsc.start(now);
      ringOsc.stop(now + 0.2);
    } catch {
      // Ignore audio errors
    }
  }

  // ═══════════════════════════════════════════════════════════════
  //  v49 INTERACTIVE TRAIL DETAILS FOLEY (Zero-GC procedural SFX)
  // ═══════════════════════════════════════════════════════════════

  /**
   * Crisp dry pine branch crack — dual short high-passed noise crack bursts
   * (8ms + 18ms delayed secondary splinter snap) + resonant woody bandpass thwack (680Hz -> 240Hz).
   * @param {number} [intensity=0.85]
   */
  playBranchSnap(intensity = 0.85) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const level = clamp(Number.isFinite(Number(intensity)) ? Number(intensity) : 0.85, 0.1, 1.5);
      const amp = level * this._sfxVolume;
      const jitter = 0.92 + Math.random() * 0.16;

      // 1. Dual short high-passed noise crack bursts (primary 8ms + delayed 18ms splinter snap)
      if (this._whiteBuffer) {
        const bufDur = this._whiteBuffer.duration || 1.5;
        const maxOffset = Math.max(0, bufDur - 0.05);

        // Primary crack (8ms)
        const s1 = ctx.createBufferSource();
        s1.buffer = this._whiteBuffer;
        const hp1 = ctx.createBiquadFilter();
        hp1.type = 'highpass';
        hp1.frequency.setValueAtTime(1900 * jitter, now);
        hp1.Q.setValueAtTime(1.1, now);
        const g1 = ctx.createGain();
        g1.gain.setValueAtTime(0.001, now);
        g1.gain.linearRampToValueAtTime(clamp(0.26 * amp, 0.02, 0.34), now + 0.001);
        g1.gain.exponentialRampToValueAtTime(0.001, now + 0.009);
        s1.connect(hp1);
        hp1.connect(g1);
        g1.connect(this._masterGain);
        if (this._reverbSend) g1.connect(this._reverbSend);
        this._bindAutoDisconnect(s1, [hp1, g1]);
        s1.start(now, Math.random() * maxOffset, 0.012);

        // Secondary splinter snap (18ms delay)
        const t2 = now + 0.018;
        const s2 = ctx.createBufferSource();
        s2.buffer = this._whiteBuffer;
        const hp2 = ctx.createBiquadFilter();
        hp2.type = 'highpass';
        hp2.frequency.setValueAtTime(2450 * jitter, t2);
        hp2.Q.setValueAtTime(1.4, t2);
        const g2 = ctx.createGain();
        g2.gain.setValueAtTime(0.001, t2);
        g2.gain.linearRampToValueAtTime(clamp(0.18 * amp, 0.015, 0.25), t2 + 0.001);
        g2.gain.exponentialRampToValueAtTime(0.001, t2 + 0.015);
        s2.connect(hp2);
        hp2.connect(g2);
        g2.connect(this._masterGain);
        if (this._reverbSend) g2.connect(this._reverbSend);
        this._bindAutoDisconnect(s2, [hp2, g2]);
        s2.start(t2, Math.random() * maxOffset, 0.018);
      }

      // 2. Resonant woody bandpass thwack (680Hz -> 240Hz)
      const osc = ctx.createOscillator();
      const bp = ctx.createBiquadFilter();
      const oGain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(680 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(240 * jitter, now + 0.036);
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(460 * jitter, now);
      bp.Q.setValueAtTime(3.2, now);
      oGain.gain.setValueAtTime(0.001, now);
      oGain.gain.linearRampToValueAtTime(clamp(0.16 * amp, 0.015, 0.22), now + 0.002);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);
      osc.connect(bp);
      bp.connect(oGain);
      oGain.connect(this._masterGain);
      if (this._reverbSend) oGain.connect(this._reverbSend);
      this._bindAutoDisconnect(osc, [bp, oGain]);
      osc.start(now);
      osc.stop(now + 0.048);
    } catch {
      // Ignore audio errors
    }
  }

  /**
   * Crisp alpine slate/granite stone clack & tumbling rattle — 2–3 short metallic-stony
   * bandpass impulses (1400–2800Hz, 12–25ms decay) scaled by intensity.
   * @param {number} [intensity=0.7]
   */
  playRockClatter(intensity = 0.7) {
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;
    if (!this._whiteBuffer) return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const level = clamp(Number.isFinite(Number(intensity)) ? Number(intensity) : 0.7, 0.1, 1.5);
      const amp = level * this._sfxVolume;
      const count = level >= 0.55 ? 3 : 2;
      const bufDur = this._whiteBuffer.duration || 1.5;
      const maxOffset = Math.max(0, bufDur - 0.05);

      let offsetSec = 0;
      for (let i = 0; i < count; i++) {
        if (i > 0) offsetSec += 0.028 + Math.random() * 0.022;
        const t0 = now + offsetSec;
        const decay = 0.012 + Math.random() * 0.013; // 12–25ms
        const freq = 1400 + Math.random() * 1400; // 1400–2800Hz
        const bounceGain = i === 0 ? 1.0 : i === 1 ? 0.62 : 0.38;

        const src = ctx.createBufferSource();
        src.buffer = this._whiteBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(freq, t0);
        bp.Q.setValueAtTime(5.5 + Math.random() * 2.5, t0);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.linearRampToValueAtTime(clamp(0.24 * amp * bounceGain, 0.012, 0.30), t0 + 0.0015);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + decay);

        src.connect(bp);
        bp.connect(gain);
        gain.connect(this._masterGain);
        if (this._reverbSend) gain.connect(this._reverbSend);
        this._bindAutoDisconnect(src, [bp, gain]);
        src.start(t0, Math.random() * maxOffset, decay + 0.006);
      }
    } catch {
      // Ignore audio errors
    }
  }

  /**
   * Subtle low-frequency weathered cedar timber groan/creak (110–190Hz pitch-modulated
   * filtered saw/noise burst) triggered softly when creakIntensity > 0.18 with a ~0.22s cooldown.
   * @param {number} creakIntensity
   * @param {number} dt
   */
  updateBridgeCreak(creakIntensity, dt) {
    const safeDt = typeof dt === 'number' && Number.isFinite(dt) && dt > 0 ? dt : 0.016;
    const nextCd = (this._bridgeCreakCooldown || 0) - safeDt;
    this._bridgeCreakCooldown = nextCd > 0 ? nextCd : 0;

    if (!Number.isFinite(creakIntensity) || creakIntensity <= 0.18 || this._bridgeCreakCooldown > 0) return;
    if (!this._ctx || !this._masterGain || this._muted || this._sfxVolume <= 0.001 || this._ctx.state !== 'running') return;

    this._bridgeCreakCooldown = 0.22 + Math.random() * 0.08;

    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const level = clamp((creakIntensity - 0.18) / 0.82, 0.05, 1.0);
      const amp = level * this._sfxVolume;
      const startFreq = 110 + Math.random() * 55; // 110–165Hz
      const peakFreq = clamp(startFreq * (1.14 + Math.random() * 0.16), 125, 190);
      const dur = 0.14 + Math.random() * 0.07;

      // 1. Pitch-modulated filtered sawtooth timber groan (110–190Hz)
      const osc = ctx.createOscillator();
      const filt = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.linearRampToValueAtTime(peakFreq, now + dur * 0.42);
      osc.frequency.exponentialRampToValueAtTime(startFreq * 0.92, now + dur);

      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(startFreq * 1.45, now);
      filt.frequency.linearRampToValueAtTime(peakFreq * 1.5, now + dur * 0.45);
      filt.Q.setValueAtTime(4.2, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(clamp(0.065 * amp, 0.008, 0.09), now + dur * 0.25);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(filt);
      filt.connect(gain);
      gain.connect(this._masterGain);
      if (this._reverbSend) gain.connect(this._reverbSend);
      this._bindAutoDisconnect(osc, [filt, gain]);
      osc.start(now);
      osc.stop(now + dur + 0.015);

      // 2. Soft low-mid fibrous cedar friction noise burst
      const noiseBuf = this._pinkBuffer || this._whiteBuffer;
      if (noiseBuf) {
        const bufDur = noiseBuf.duration || 1.5;
        const maxOffset = Math.max(0, bufDur - dur - 0.05);
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        const nFilt = ctx.createBiquadFilter();
        nFilt.type = 'bandpass';
        nFilt.frequency.setValueAtTime(185 + Math.random() * 85, now);
        nFilt.Q.setValueAtTime(2.8, now);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, now);
        nGain.gain.linearRampToValueAtTime(clamp(0.04 * amp, 0.005, 0.06), now + dur * 0.3);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

        src.connect(nFilt);
        nFilt.connect(nGain);
        nGain.connect(this._masterGain);
        if (this._reverbSend) nGain.connect(this._reverbSend);
        this._bindAutoDisconnect(src, [nFilt, nGain]);
        src.start(now, Math.random() * maxOffset, dur + 0.01);
      }
    } catch {
      // Ignore audio errors
    }
  }

  // ═══════════════════════════════════════════════════════════════
  //  STATE EXTRACTION (Null-safe for any BikePhysicsEngine snapshot)
  // ═══════════════════════════════════════════════════════════════
  _parseState(state) {
    const s = state || {};
    const speedKmh =
      typeof s.speedKmh === 'number'
        ? Math.max(0, s.speedKmh)
        : typeof s.speed === 'number'
          ? Math.max(0, s.speed * 3.6)
          : 0;
    const speedMs = speedKmh / 3.6;
    const surface = String(s.surface || (s.airborne ? 'airborne' : 'dirt')).toLowerCase();
    const grounded =
      s.isGrounded !== undefined
        ? Boolean(s.isGrounded)
        : s.grounded !== undefined
          ? Boolean(s.grounded)
          : s.airborne !== undefined
            ? !s.airborne
            : surface !== 'airborne';
    const brake = clamp(
      Number(
        s.brake ??
          s.braking ??
          Math.max(Number(s.brakeFront) || 0, Number(s.brakeRear) || 0)
      ) || 0,
      0,
      1
    );
    const drift = clamp(
      s.drift !== undefined
        ? (typeof s.drift === 'boolean' ? (s.drift ? 1 : 0) : Number(s.drift) || 0)
        : s.isDrifting || s.drifting
          ? 1
          : 0,
      0,
      1
    );
    const lateralSlip = Math.abs(
      Number(s.lateralSlip ?? s.slipAngle ?? s.slideSpeed ?? s.vLat ?? s.vxLocal ?? 0) || 0
    );
    const pedaling = Boolean(
      s.pedaling || s.isPedaling || s.pedal > 0.05 || s.throttle > 0.05
    );
    const gear =
      typeof s.gear === 'number' && Number.isFinite(s.gear)
        ? clamp(Math.round(s.gear), 1, 7)
        : speedKmh < 12 ? 1
          : speedKmh < 20 ? 2
            : speedKmh < 29 ? 3
              : speedKmh < 39 ? 4
                : speedKmh < 50 ? 5
                  : speedKmh < 62 ? 6 : 7;
    const slope =
      typeof s.slope === 'number'
        ? s.slope
        : typeof s.gradePct === 'number'
          ? -s.gradePct / 100
          : 0;
    const pitch = typeof s.pitch === 'number' ? s.pitch : 0;
    const hitImpact = clamp(Number(s.hitImpact ?? s.impact ?? 0) || 0, 0, 1.5);
    const eventCallout = s.eventCallout ? String(s.eventCallout) : '';
    const finished = Boolean(s.finished || s.isFinished || s.raceFinished);
    const crashed = Boolean(s.crashed || s.isCrashed);
    const verticalVel =
      typeof s.vy === 'number'
        ? s.vy
        : s.velocity && typeof s.velocity.y === 'number'
          ? s.velocity.y
          : 0;
    const steerAngle = Number(s.steerAngle ?? s.steer ?? 0) || 0;
    const roll = typeof s.roll === 'number' ? s.roll : 0;
    const cornerLoad01 =
      typeof s.cornerLoad01 === 'number' ? clamp(s.cornerLoad01, 0, 1) : 0;
    const forkCompression = clamp(
      Number(s.forkCompression ?? s.frontCompression ?? 0) || 0,
      0,
      1.5
    );
    const rearCompression = clamp(
      Number(s.rearCompression ?? s.shockCompression ?? 0) || 0,
      0,
      1.5
    );
    const frontSuspComp = clamp(
      Number(s.frontSuspComp ?? s.forkCompression ?? s.frontCompression ?? 0) || 0,
      0,
      1.5
    );
    const rearSuspComp = clamp(
      Number(s.rearSuspComp ?? s.rearCompression ?? s.shockCompression ?? 0) || 0,
      0,
      1.5
    );
    const bottomOutIntensity = clamp(Number(s.bottomOutIntensity ?? 0) || 0, 0, 1.5);
    const impactG = clamp(Number(s.impactG ?? 0) || 0, 0, 12);
    const barTwitchRaw = Number(s.barTwitch ?? 0);
    const barTwitch = Number.isFinite(barTwitchRaw) ? clamp(barTwitchRaw, -1, 1) : 0;
    const brakeDive = clamp(Number(s.brakeDive ?? 0) || 0, 0, 1.5);
    const rearSlipAngleRaw = Number(s.rearSlipAngle ?? 0);
    const rearSlipAngle = Number.isFinite(rearSlipAngleRaw) ? rearSlipAngleRaw : 0;
    const tireLoadRear = clamp(Number(s.tireLoadRear ?? 0) || 0, 0, 2.5);
    const counterPumpSuccess = Boolean(s.counterPumpSuccess);
    const whipSnapIntensity = clamp(Number(s.whipSnapIntensity ?? 0) || 0, 0, 1.5);

    // v27 Air-Control state (safely defaulted)
    const airRollRaw = Number(s.airRoll ?? 0);
    const airRoll = Number.isFinite(airRollRaw) ? airRollRaw : 0;
    const scrubActive = Boolean(s.scrubActive);
    const scrubIntensityRaw = Number(s.scrubIntensity ?? 0);
    const scrubIntensity = Number.isFinite(scrubIntensityRaw) ? clamp(scrubIntensityRaw, 0, 1.5) : 0;
    const slopePitchTargetRaw = Number(s.slopePitchTarget ?? 0);
    const slopePitchTarget = Number.isFinite(slopePitchTargetRaw) ? slopePitchTargetRaw : 0;
    const pitchMatchRaw = Number(s.pitchMatch01 ?? 0);
    const pitchMatch01 = Number.isFinite(pitchMatchRaw) ? clamp(pitchMatchRaw, 0, 1) : 0;
    const airWhipPeakRaw = Number(s.airWhipPeak ?? 0);
    const airWhipPeak = Number.isFinite(airWhipPeakRaw) ? airWhipPeakRaw : 0;
    const airWhipRaw = Number(s.airWhip ?? s.airWhipAngle ?? 0);
    const airWhip = Number.isFinite(airWhipRaw) ? airWhipRaw : 0;

    // v36 Mechanics telemetry (safely defaulted, zero allocations)
    const casingEventSeqRaw = Number(s.casingEventSeq ?? 0);
    const casingEventSeq = Number.isFinite(casingEventSeqRaw) ? casingEventSeqRaw : 0;
    const lastLandingType = s.lastLandingType ? String(s.lastLandingType).toLowerCase() : '';
    const wobbleAmpRaw = Number(s.wobbleAmp ?? 0);
    const wobbleAmp = Number.isFinite(wobbleAmpRaw) ? clamp(wobbleAmpRaw, 0, 1.5) : 0;
    const wobblePhaseRaw = Number(s.wobblePhase ?? 0);
    const wobblePhase = Number.isFinite(wobblePhaseRaw) ? wobblePhaseRaw : 0;
    const onWetRoot = Boolean(s.onWetRoot);
    const wetRootSlipRaw = Number(s.wetRootSlip ?? 0);
    const wetRootSlip = Number.isFinite(wetRootSlipRaw) ? clamp(wetRootSlipRaw, 0, 1) : 0;
    const brakeFrontRaw = Number(s.brakeFront ?? 0);
    const brakeFront = Number.isFinite(brakeFrontRaw) ? clamp(brakeFrontRaw, 0, 1) : 0;
    const brakeRearRaw = Number(s.brakeRear ?? 0);
    const brakeRear = Number.isFinite(brakeRearRaw) ? clamp(brakeRearRaw, 0, 1) : 0;
    const frontWashoutRaw = Number(s.frontWashout01 ?? 0);
    const frontWashout01 = Number.isFinite(frontWashoutRaw) ? clamp(frontWashoutRaw, 0, 1) : 0;
    const rearLockRaw = Number(s.rearLock01 ?? 0);
    const rearLock01 = Number.isFinite(rearLockRaw) ? clamp(rearLockRaw, 0, 1) : 0;
    const splitChoiceSeqRaw = Number(s.splitChoiceSeq ?? 0);
    const splitChoiceSeq = Number.isFinite(splitChoiceSeqRaw) ? splitChoiceSeqRaw : 0;

    const hasPos =
      typeof s.x === 'number' && typeof s.z === 'number'
        ? true
        : Boolean(s.position && typeof s.position.x === 'number' && typeof s.position.z === 'number');
    const posX =
      typeof s.x === 'number'
        ? s.x
        : s.position && typeof s.position.x === 'number'
          ? s.position.x
          : 0;
    const posY =
      typeof s.y === 'number'
        ? s.y
        : s.position && typeof s.position.y === 'number'
          ? s.position.y
          : 0;
    const posZ =
      typeof s.z === 'number'
        ? s.z
        : s.position && typeof s.position.z === 'number'
          ? s.position.z
          : 0;

    const checkpointsPassed =
      typeof s.checkpointsPassed === 'number' && Number.isFinite(s.checkpointsPassed)
        ? Math.max(0, Math.floor(s.checkpointsPassed))
        : 0;

    let out = this._parsedStateCache;
    if (!out) {
      out = this._parsedStateCache = {};
    }
    out.speedKmh = speedKmh;
    out.speedMs = speedMs;
    out.surface = surface;
    out.grounded = grounded;
    out.brake = brake;
    out.drift = drift;
    out.lateralSlip = lateralSlip;
    out.pedaling = pedaling;
    out.gear = gear;
    out.slope = slope;
    out.pitch = pitch;
    out.hitImpact = hitImpact;
    out.eventCallout = eventCallout;
    out.finished = finished;
    out.crashed = crashed;
    out.checkpointsPassed = checkpointsPassed;
    out.verticalVel = verticalVel;
    out.steerAngle = steerAngle;
    out.roll = roll;
    out.cornerLoad01 = cornerLoad01;
    out.forkCompression = forkCompression;
    out.rearCompression = rearCompression;
    out.frontSuspComp = frontSuspComp;
    out.rearSuspComp = rearSuspComp;
    out.bottomOutIntensity = bottomOutIntensity;
    out.impactG = impactG;
    out.barTwitch = barTwitch;
    out.brakeDive = brakeDive;
    out.rearSlipAngle = rearSlipAngle;
    out.tireLoadRear = tireLoadRear;
    out.counterPumpSuccess = counterPumpSuccess;
    out.whipSnapIntensity = whipSnapIntensity;
    out.airRoll = airRoll;
    out.scrubActive = scrubActive;
    out.scrubIntensity = scrubIntensity;
    out.slopePitchTarget = slopePitchTarget;
    out.pitchMatch01 = pitchMatch01;
    out.airWhipPeak = airWhipPeak;
    out.airWhip = airWhip;
    out.casingEventSeq = casingEventSeq;
    out.lastLandingType = lastLandingType;
    out.wobbleAmp = wobbleAmp;
    out.wobblePhase = wobblePhase;
    out.onWetRoot = onWetRoot;
    out.wetRootSlip = wetRootSlip;
    out.brakeFront = brakeFront;
    out.brakeRear = brakeRear;
    out.frontWashout01 = frontWashout01;
    out.rearLock01 = rearLock01;
    out.splitChoiceSeq = splitChoiceSeq;
    out.hasPos = hasPos;
    out.posX = posX;
    out.posY = posY;
    out.posZ = posZ;
    out.lastObstacleHit = s.lastObstacleHit || null;
    out.pumpBoostEvent = s.pumpBoostEvent || null;
    out.raw = s;
    return out;
  }

  // ═══════════════════════════════════════════════════════════════
  //  MAIN UPDATE LOOP
  // ═══════════════════════════════════════════════════════════════
  /**
   * @param {number} dt Delta time in seconds
   * @param {object} state Physics state from BikePhysicsEngine
   * @param {object} bikeRig Rig from createDownhillBike(THREE)
   * @param {import('three').PerspectiveCamera} camera
   * @param {'fpv' | 'chase'} [cameraMode='fpv']
   * @param {object | null} [ragdollPose=null]
   */
  update(dt, state, bikeRig, camera, cameraMode = 'fpv', ragdollPose = null) {
    if (this._disposed) return;

    const safeDt = clamp(Number(dt) || 0.016, 0.0005, 0.1);
    this._simTimeSec += safeDt;
    const st = this._parseState(state);
    this._currentSurface = st.surface || 'dirt';

    // Track airtime & landing transitions
    let landingIntensity = 0;
    if (!st.grounded) {
      this._airTime += safeDt;
    } else {
      if (!this._prevGrounded && this._airTime > 0.08) {
        const impactVel = Math.abs(this._prevVerticalVel);
        landingIntensity = clamp(
          Math.max(this._airTime * 0.85, impactVel / 8.5),
          0.20,
          1.0
        );
        this._landingDipVel -= landingIntensity * 3.15;
        this._camImpactDipVel -= landingIntensity * 2.25;
        this._landingFovPunchVel += landingIntensity * 38.0;
        this._trauma = Math.min(1.0, this._trauma + landingIntensity * 0.72);
        if (this._airTime > 0.12 || impactVel > 2.2) {
          if (st.lastLandingType === 'clean') {
            this._triggerCleanLandingThump(landingIntensity);
          } else {
            this._triggerLandingThud(landingIntensity, st.pitchMatch01);
          }
        }
      }
      this._airTime = 0;
    }

    // v27 Air-Control: scrub FOV punch & whip/scrub air-whoosh trigger
    const scrubRisingEdge = st.scrubActive && !this._prevScrubActive;
    if (scrubRisingEdge && !st.crashed) {
      this._scrubFovPunch = 2.8;
    }
    this._scrubFovPunch = lerp(this._scrubFovPunch, 0, dampFactor(6.5, safeDt));
    if (this._scrubFovPunch < 0.01) this._scrubFovPunch = 0;

    const dAirWhipDt = Math.abs(st.airWhip - this._prevAirWhip) / safeDt;
    const dAirRollDt = Math.abs(st.airRoll - this._prevAirRoll) / safeDt;
    const whipAngVel = Math.max(dAirWhipDt, dAirRollDt);
    if (!st.crashed && (scrubRisingEdge || (!st.grounded && whipAngVel > 1.8))) {
      const whooshIntensity = scrubRisingEdge
        ? clamp(0.6 + st.scrubIntensity * 0.4, 0.55, 1.0)
        : clamp((whipAngVel - 1.2) / 4.0, 0.35, 1.0);
      this._triggerAirWhoosh(whooshIntensity);
    }
    this._prevScrubActive = st.scrubActive;
    this._prevAirWhip = st.airWhip;
    this._prevAirRoll = st.airRoll;

    // Suspension bottom-out SFX & camera compression kick
    const bottomOutActive = st.bottomOutIntensity > 0.22;
    if (bottomOutActive && !st.crashed) {
      if (!this._prevBottomOutActive || this._simTimeSec - this._lastBottomOutTime >= 0.28) {
        this._triggerBottomOutSfx(st.bottomOutIntensity);
      }
      this._camImpactDipVel -= clamp(st.bottomOutIntensity, 0, 1.2) * 1.95 * safeDt * 60;
      this._trauma = Math.min(1.0, this._trauma + st.bottomOutIntensity * 0.28 * safeDt * 6);
    }
    this._prevBottomOutActive = bottomOutActive;

    // G-force landing/drop camera compression kick
    if (!st.crashed && st.impactG > 0.35) {
      const gKick = clamp((st.impactG - 0.35) / 5.5, 0, 1.2);
      this._camImpactDipVel -= gKick * 2.6 * safeDt * 18;
    }

    // Clean counter-pump landing absorption chime (rising edge)
    if (st.counterPumpSuccess && !this._prevCounterPumpSuccess && !st.crashed) {
      this._triggerCounterPumpChime();
    }
    this._prevCounterPumpSuccess = st.counterPumpSuccess;

    // Obstacle collision SFX & camera punch/shake (sequence-tracked)
    const obsHit = st.lastObstacleHit;
    if (obsHit && typeof obsHit.seq === 'number' && obsHit.seq > this._prevObstacleHitSeq) {
      this._prevObstacleHitSeq = obsHit.seq;
      const isCrash = obsHit.severity === 'crash';
      const speedNorm = clamp((Number(obsHit.speedMs) || st.speedMs || 6) / 14, 0.35, 1.3);
      const scale = clamp(speedNorm, 0.6, 1.15);
      this._trauma = Math.min(1.0, this._trauma + (isCrash ? 0.85 : 0.42) * scale);
      this._camImpactDipVel -= (isCrash ? 2.8 : 1.35) * scale;
      this._landingFovPunchVel += (isCrash ? 24.0 : 11.0) * scale;
      this._triggerObstacleHitSfx(obsHit.kind || 'rock', obsHit.severity || 'scrape', speedNorm);
    }

    // Pump boost acceleration surge SFX & crisp brief FOV punch (sequence-tracked)
    const pumpEv = st.pumpBoostEvent;
    if (pumpEv && typeof pumpEv.seq === 'number' && pumpEv.seq > this._prevPumpBoostSeq) {
      this._prevPumpBoostSeq = pumpEv.seq;
      const gainKmh = Math.max(0.5, Number(pumpEv.gainKmh) || 4);
      const intensity = clamp(gainKmh / 10, 0.45, 1.2);
      this._pumpFovPunchVel += 28.0 * intensity;
      this._landingDipVel += 0.35 * intensity;
      this._triggerPumpBoostSfx(gainKmh, intensity);
    }

    // v36 Casing / heavy suspension bottom-out clunk (sequence-tracked)
    if (st.casingEventSeq > this._prevCasingEventSeq) {
      this._prevCasingEventSeq = st.casingEventSeq;
      if (!st.crashed) {
        const casingIntensity = clamp(Math.max(st.bottomOutIntensity, st.impactG / 6.0, 0.78), 0.55, 1.25);
        this._triggerCasingClunk(casingIntensity);
      }
    }

    // v36 Wet root slip slap (0.14s cooldown inside _triggerWetRootSlap)
    if (!st.crashed && st.grounded && st.onWetRoot && st.wetRootSlip > 0.25) {
      this._triggerWetRootSlap(st.wetRootSlip);
    }

    // v36 A-Line split choice confident tactile marker (sequence-tracked)
    if (st.splitChoiceSeq > this._prevSplitChoiceSeq) {
      this._prevSplitChoiceSeq = st.splitChoiceSeq;
      if (!st.crashed) {
        this._triggerALineChoiceSfx();
      }
    }

    // Crash thud on rising edge
    if (st.crashed && !this._prevCrashed) {
      this._landingDipVel -= 2.4;
      this._landingFovPunchVel += 26.0;
      this._trauma = Math.min(1.0, this._trauma + 0.95);
      this._triggerCrashThud();
    }

    // Impact trauma shake
    if (st.hitImpact > 0.05) {
      this._trauma = Math.min(1.0, this._trauma + st.hitImpact * 0.65);
      if (st.hitImpact > 0.18) {
        this._landingDipVel -= clamp(st.hitImpact, 0, 1.0) * 1.1;
        this._camImpactDipVel -= clamp(st.hitImpact, 0, 1.0) * 1.25;
        this._landingFovPunchVel += clamp(st.hitImpact, 0, 1.0) * 16.0;
      }
    }

    // Checkpoint / finish chime triggers (melodic chord ONLY for sector splits & finish)
    if (st.checkpointsPassed > this._prevCheckpointsPassed) {
      this._triggerChime(false);
    }
    this._prevCheckpointsPassed = st.checkpointsPassed;
    if (st.finished && !this._prevFinished) {
      this._triggerChime(true);
    } else if (st.eventCallout && st.eventCallout !== this._prevEventCallout) {
      const lower = st.eventCallout.toLowerCase();
      if (lower.includes('finish') || lower.includes('complete')) {
        this._triggerChime(true);
      } else if (lower.includes('checkpoint') || lower.includes('sector')) {
        this._triggerChime(false);
      } else if (
        lower.includes('looped out') ||
        lower.includes('переворот') ||
        lower.includes('sketchy whip') ||
        lower.includes('кривой вип') ||
        lower.includes('whip washout') ||
        lower.includes('срыв') ||
        lower.includes('penalty') ||
        lower.includes('штраф')
      ) {
        this._triggerCalloutTick('warn');
      } else if (lower.includes('pro line') || lower.includes('про-линия')) {
        this._triggerCalloutTick('proline');
      } else if (lower.includes('manual') || lower.includes('мануал')) {
        this._triggerCalloutTick('manual');
      } else if (lower.includes('berm flow') || lower.includes('контруклон')) {
        this._triggerCalloutTick('berm');
      } else if (lower.includes('whip') || lower.includes('clean') || lower.includes('stomped')) {
        this._triggerCalloutTick(lower.includes('whip') ? 'whip' : lower.includes('clean') ? 'clean' : 'stomped');
      } else if (lower.includes('drop') || lower.includes('rock garden') || lower.includes('каменная')) {
        this._triggerCalloutTick(lower.includes('drop') ? 'drop' : 'rock');
      } else if (
        lower.includes('wall-ride') ||
        lower.includes('wallride') ||
        lower.includes('воллрайд') ||
        lower.includes('drift') ||
        lower.includes('pump')
      ) {
        this._triggerCalloutTick(
          lower.includes('wall') || lower.includes('воллрайд') ? 'wallride' : lower.includes('drift') ? 'drift' : 'pump'
        );
      } else if (
        lower.includes('gate') ||
        lower.includes('clear') ||
        lower.includes('air') ||
        lower.includes('bridge') ||
        lower.includes('split')
      ) {
        this._triggerCalloutTick('default');
      }
    }

    // Track smoothed longitudinal acceleration & suspension velocity for FPV dolly/chatter
    const rawAccel = clamp((st.speedKmh - this._prevSpeedKmh) / safeDt, -55, 55);
    this._accelSmoothed = lerp(this._accelSmoothed, rawAccel, dampFactor(7.0, safeDt));
    const suspComp = (st.frontSuspComp + st.rearSuspComp) * 0.5;
    const rawSuspVel = st.grounded ? clamp(Math.abs(suspComp - this._prevSuspComp) / safeDt, 0, 8.0) : 0;
    this._suspVelSmoothed = lerp(this._suspVelSmoothed, rawSuspVel, dampFactor(14.0, safeDt));

    this._prevGrounded = st.grounded;
    this._prevCrashed = st.crashed;
    this._prevSpeedKmh = st.speedKmh;
    this._prevVerticalVel = st.verticalVel;
    this._prevSuspComp = suspComp;
    this._prevEventCallout = st.eventCallout;
    this._prevFinished = st.finished;

    // Spring-damper for landing shock dip (crisp downward thump with clean rebound)
    const springK = 160;
    const dampingC = 18.0;
    const accelDip = -springK * this._landingDip - dampingC * this._landingDipVel;
    this._landingDipVel += accelDip * safeDt;
    this._landingDip += this._landingDipVel * safeDt;
    this._landingDip = clamp(this._landingDip, -0.30, 0.12);

    // Damped vertical spring for G-force landing head-dip (FPV <= -0.14m, Chase <= -0.22m)
    const impactK = 195;
    const impactC = 21.0;
    const accelImpactDip = -impactK * this._camImpactDip - impactC * this._camImpactDipVel;
    this._camImpactDipVel += accelImpactDip * safeDt;
    this._camImpactDip += this._camImpactDipVel * safeDt;
    this._camImpactDip = clamp(this._camImpactDip, -0.22, 0.06);

    // Spring-damper for brief landing micro-FOV punch
    const fovK = 220;
    const fovC = 22.0;
    const accelFov = -fovK * this._landingFovPunch - fovC * this._landingFovPunchVel;
    this._landingFovPunchVel += accelFov * safeDt;
    this._landingFovPunch += this._landingFovPunchVel * safeDt;
    this._landingFovPunch = clamp(this._landingFovPunch, -1.2, 4.5);

    // Spring-damper for crisp brief pump surge FOV punch
    const pumpFovK = 240;
    const pumpFovC = 20.0;
    const accelPumpFov = -pumpFovK * this._pumpFovPunch - pumpFovC * this._pumpFovPunchVel;
    this._pumpFovPunchVel += accelPumpFov * safeDt;
    this._pumpFovPunch += this._pumpFovPunchVel * safeDt;
    this._pumpFovPunch = clamp(this._pumpFovPunch, -1.0, 4.2);

    // Trauma decay
    this._trauma = Math.max(0, this._trauma - safeDt * 1.9);
    this._shakeTime += safeDt;

    // 1. Update Camera (FPV, Chase, or Ragdoll Crash Tracking)
    if (camera) {
      this._updateCamera(safeDt, st, bikeRig, camera, cameraMode, ragdollPose);
    }

    // 2. Defensive self-healing AudioContext resume & masterGain guard
    if (!this._disposed && !this._suspended && this._ctx) {
      if (this._ctx.state === 'suspended' && typeof this._ctx.resume === 'function') {
        const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (nowMs - this._lastResumeAttemptTime >= 500) {
          this._lastResumeAttemptTime = nowMs;
          const p = this._ctx.resume();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              if (!this._disposed && !this._suspended) this._restoreMasterGainAndFilter();
            }).catch(() => {});
          }
        }
      } else if (
        !this._muted &&
        this._ctx.state === 'running' &&
        this._masterGain &&
        this._masterGain.gain &&
        this._masterGain.gain.value < 0.01 &&
        this._masterVolume >= 0.01
      ) {
        this._restoreMasterGainAndFilter();
      }
    }

    // 3. Update Procedural Web Audio
    this._updateAudio(safeDt, st, cameraMode);

    // 3. Legacy low-poly roost disabled by default (replaced by volumetric TrailDustSprayVFX)
    if (this._enableLegacyRoost) this._updateRoostVFX(safeDt, st, bikeRig);
  }

  _sampleGroundY(x, z) {
    if (this.track && typeof this.track.getSurfaceAt === 'function') {
      const s = this.track.getSurfaceAt(x, z);
      if (s && typeof s.y === 'number' && Number.isFinite(s.y)) return s.y;
    }
    if (this._track && this._track !== this.track && typeof this._track.getSurfaceAt === 'function') {
      const s = this._track.getSurfaceAt(x, z);
      if (s && typeof s.y === 'number' && Number.isFinite(s.y)) return s.y;
    }
    if (this._getGroundHeight) {
      const y = this._getGroundHeight(x, z);
      if (typeof y === 'number' && Number.isFinite(y)) return y;
    }
    return null;
  }

  _readVec3(src, out) {
    if (!src || !out) return false;
    if (Array.isArray(src)) {
      const x = Number(src[0]);
      const y = Number(src[1]);
      const z = Number(src[2]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false;
      out.set(x, y, z);
      return true;
    }
    if (typeof src.x === 'number' && typeof src.y === 'number' && typeof src.z === 'number') {
      if (!Number.isFinite(src.x) || !Number.isFinite(src.y) || !Number.isFinite(src.z)) return false;
      out.set(src.x, src.y, src.z);
      return true;
    }
    return false;
  }

  _readQuat(src, out) {
    if (!src || !out) return false;
    if (Array.isArray(src)) {
      const x = Number(src[0]);
      const y = Number(src[1]);
      const z = Number(src[2]);
      const w = Number(src[3]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(w)) return false;
      out.set(x, y, z, w).normalize();
      return true;
    }
    if (
      typeof src.x === 'number' &&
      typeof src.y === 'number' &&
      typeof src.z === 'number' &&
      typeof src.w === 'number'
    ) {
      if (!Number.isFinite(src.x) || !Number.isFinite(src.y) || !Number.isFinite(src.z) || !Number.isFinite(src.w)) {
        return false;
      }
      out.set(src.x, src.y, src.z, src.w).normalize();
      return true;
    }
    return false;
  }

  // ═══════════════════════════════════════════════════════════════
  //  CAMERA SYSTEM (Horizon-Stabilized FPV, Heroic Chase & Ragdoll Cam)
  // ═══════════════════════════════════════════════════════════════
  _updateCamera(dt, st, bikeRig, camera, cameraMode, ragdollPose = null) {
    const THREE = this.THREE;
    if (!THREE) return;

    const ragdollActive = Boolean(st.crashed && ragdollPose && ragdollPose.active);

    // On exit from ragdoll (full restart), snap cleanly back to the bike (zero swoop)
    if (!ragdollActive && this._prevRagdollActive) {
      this._prevRagdollActive = false;
      this._cameraInitialized = false;
      this._ragdollFovBoost = 0;
      this._ragdollOrbitTime = 0;
    }

    const group = bikeRig ? (bikeRig.group || bikeRig.bikeRoot || null) : null;
    if (group && typeof group.updateMatrixWorld === 'function') {
      group.updateMatrixWorld(true);
    }

    // Dynamic Speed FOV scaled from base FOV:
    // Non-linear speedNorm^1.35 curve ramps FPV up to +24° at 75-85 km/h for visceral GoPro edge rush
    const speedT = clamp(st.speedKmh / 70, 0, 1);
    const speedNorm = clamp(st.speedKmh / 82, 0, 1);
    const fovCurve = Math.pow(speedNorm, 1.35);
    const targetFov =
      cameraMode === 'fpv'
        ? lerp(this._baseFovFpv, this._baseFovFpv + 24, fovCurve)
        : lerp(this._baseFovChase, this._baseFovChase + 14, fovCurve);
    if (ragdollActive) {
      if (!this._prevRagdollActive) {
        this._ragdollFovBoost = 4.0;
        this._ragdollOrbitTime = 0;
      } else {
        this._ragdollFovBoost = lerp(this._ragdollFovBoost, 0, dampFactor(2.4, dt));
      }
    } else {
      this._ragdollFovBoost = 0;
    }

    if (!this._cameraInitialized || this._prevCameraMode !== cameraMode) {
      this._currentFov = targetFov;
    } else {
      this._currentFov = lerp(this._currentFov, targetFov, dampFactor(9.5, dt));
    }
    const fovPunch = this._landingFovPunch * (cameraMode === 'fpv' ? 1.0 : 0.55);
    const pumpFov = ragdollActive ? 0 : this._pumpFovPunch * (cameraMode === 'fpv' ? 1.0 : 0.6);
    const scrubFov = ragdollActive ? 0 : this._scrubFovPunch;
    const appliedFov = clamp(this._currentFov + fovPunch + pumpFov + scrubFov + this._ragdollFovBoost, 35, 114);
    if (typeof camera.fov === 'number' && Math.abs(camera.fov - appliedFov) > 0.01) {
      camera.fov = appliedFov;
      if (typeof camera.updateProjectionMatrix === 'function') {
        camera.updateProjectionMatrix();
      }
    }

    // ─── Ragdoll Crash Camera (Chase 3rd-Person & FPV Tumbling Helmet) ───
    if (ragdollActive) {
      const enteringRagdoll = !this._prevRagdollActive;

      if (cameraMode === 'chase') {
        // Stable chase viewing yaw captured from pre-crash camera, bike heading, or ragdoll headForward
        if (enteringRagdoll || this._prevCameraMode !== 'chase') {
          let yaw = 0;
          let gotYaw = false;
          if (this._prevCameraMode === 'chase' && this._chaseLook && this._chasePos) {
            const dx = this._chaseLook.x - this._chasePos.x;
            const dz = this._chaseLook.z - this._chasePos.z;
            if (dx * dx + dz * dz > 1e-4) {
              yaw = Math.atan2(dx, dz);
              gotYaw = true;
            }
          }
          if (!gotYaw && camera && typeof camera.getWorldDirection === 'function') {
            camera.getWorldDirection(this._vDir);
            if (this._vDir.x * this._vDir.x + this._vDir.z * this._vDir.z > 1e-4) {
              yaw = Math.atan2(this._vDir.x, this._vDir.z);
              gotYaw = true;
            }
          }
          if (!gotYaw && group) {
            group.getWorldQuaternion(this._qWorld);
            this._vFwd.set(0, 0, 1).applyQuaternion(this._qWorld);
            if (this._vFwd.x * this._vFwd.x + this._vFwd.z * this._vFwd.z > 1e-4) {
              yaw = Math.atan2(this._vFwd.x, this._vFwd.z);
              gotYaw = true;
            }
          }
          if (!gotYaw && this._readVec3(ragdollPose.headForward, this._vFwd)) {
            if (this._vFwd.x * this._vFwd.x + this._vFwd.z * this._vFwd.z > 1e-4) {
              yaw = Math.atan2(this._vFwd.x, this._vFwd.z);
            }
          }
          this._ragdollChaseYaw = yaw;
        }

        this._ragdollOrbitTime += dt;
        const orbitYaw = this._ragdollChaseYaw + Math.sin(this._ragdollOrbitTime * 0.28) * 0.28;
        const fwdX = Math.sin(orbitYaw);
        const fwdZ = Math.cos(orbitYaw);

        // Pelvis position ONLY (never rider rotation)
        const hasPelvis = this._readVec3(ragdollPose.pelvisPos, this._vTmp);
        if (!hasPelvis) {
          if (!this._readVec3(ragdollPose.chestPos, this._vTmp)) {
            if (group) group.getWorldPosition(this._vTmp);
            else if (st.hasPos) this._vTmp.set(st.posX, st.posY, st.posZ);
          }
        }

        // Pull back ~4.6–5.8m horizontally and +1.8–2.3m vertically
        const chaseDist = 5.2 + Math.sin(this._ragdollOrbitTime * 0.45) * 0.35;
        const chaseElev = 2.05 + Math.cos(this._ragdollOrbitTime * 0.35) * 0.18;
        this._vPos.set(
          this._vTmp.x - fwdX * chaseDist,
          this._vTmp.y + chaseElev,
          this._vTmp.z - fwdZ * chaseDist
        );

        // Blended focus point: 78% chestPos + 22% bikePos when bike is within 14m
        if (!this._readVec3(ragdollPose.chestPos, this._ragdollFocusPos)) {
          this._ragdollFocusPos.copy(this._vTmp);
        }
        if (this._readVec3(ragdollPose.bikePos, this._vTmp2)) {
          const distSq = this._ragdollFocusPos.distanceToSquared(this._vTmp2);
          if (distSq <= 196) {
            this._ragdollFocusPos.lerp(this._vTmp2, 0.22);
          }
        }

        // Smooth spring-arm lag framing the flying/tumbling rider
        if (enteringRagdoll || !this._cameraInitialized || this._prevCameraMode !== 'chase') {
          this._chasePos.copy(this._vPos);
          this._chaseLook.copy(this._ragdollFocusPos);
        } else {
          this._chasePos.lerp(this._vPos, dampFactor(6.5, dt));
          this._chaseLook.lerp(this._ragdollFocusPos, dampFactor(9.5, dt));
        }

        // Keep horizontal right vector updated for creek stereo panning
        this._vRight.set(fwdZ, 0, -fwdX);

        // Enforce strict terrain clearance >= groundY + 0.85
        const camX = this._chasePos.x;
        let camY = this._chasePos.y;
        const camZ = this._chasePos.z;
        const groundY = this._sampleGroundY(camX, camZ);
        if (groundY !== null) {
          const minY = groundY + 0.85;
          if (camY < minY) {
            camY = minY;
            this._chasePos.y = minY;
          }
        }

        camera.position.set(camX, camY, camZ);
        camera.up.copy(this._vWorldUp);
        camera.lookAt(this._chaseLook);
      } else {
        // FPV Tumbling Helmet Camera
        const hasHead = this._readVec3(ragdollPose.headPos, this._vPos);
        if (!hasHead) {
          if (!this._readVec3(ragdollPose.chestPos, this._vPos)) {
            if (group) group.getWorldPosition(this._vPos);
            else if (st.hasPos) this._vPos.set(st.posX, st.posY, st.posZ);
          }
        }

        // Slight forward visor offset (0.06m) along headForward
        if (this._readVec3(ragdollPose.headForward, this._vFwd)) {
          const lenSq = this._vFwd.lengthSq();
          if (lenSq > 1e-6) {
            this._vFwd.multiplyScalar(1 / Math.sqrt(lenSq));
            this._vPos.addScaledVector(this._vFwd, 0.06);
          }
        }

        // Strict ground anti-clipping: lens NEVER clips under terrain mesh (>= groundY + 0.28)
        const camX = this._vPos.x;
        let camY = this._vPos.y;
        const camZ = this._vPos.z;
        const groundY = this._sampleGroundY(camX, camZ);
        if (groundY !== null) {
          const minY = groundY + 0.28;
          if (camY < minY) camY = minY;
        }

        // Smoothly slerp persistent _ragdollFpvQuat toward headQuat (flipped 180° Y for Three.js -Z camera forward)
        if (this._readQuat(ragdollPose.headQuat, this._ragdollTargetQuat)) {
          if (this._qFlipY) {
            this._ragdollTargetQuat.multiply(this._qFlipY);
          }
          if (enteringRagdoll || !this._cameraInitialized || this._prevCameraMode !== 'fpv') {
            this._ragdollFpvQuat.copy(this._ragdollTargetQuat);
          } else {
            this._ragdollFpvQuat.slerp(this._ragdollTargetQuat, dampFactor(11.0, dt));
          }
        } else if (enteringRagdoll && camera.quaternion) {
          this._ragdollFpvQuat.copy(camera.quaternion);
        }

        camera.position.set(camX, camY, camZ);
        camera.quaternion.copy(this._ragdollFpvQuat);

        // Keep horizontal right vector updated for creek stereo panning
        this._vRight.set(1, 0, 0).applyQuaternion(this._ragdollFpvQuat);
        this._vRight.y = 0;
        if (this._vRight.lengthSq() > 1e-6) this._vRight.normalize();
        else this._vRight.set(1, 0, 0);
      }

      this._prevRagdollActive = true;
      this._prevCameraMode = cameraMode;
      this._cameraInitialized = true;
      return;
    }

    this._prevRagdollActive = false;

    // Extract bike world origin fallback
    if (group) {
      group.getWorldPosition(this._vTmp);
      group.getWorldQuaternion(this._qWorld);
    } else if (st.raw && st.raw.position) {
      const p = st.raw.position;
      this._vTmp.set(p.x || 0, p.y || 0, p.z || 0);
      this._qWorld.identity();
    } else {
      return;
    }

    if (cameraMode === 'chase') {
      // Derive forward heading while preserving ~55% of downhill slope pitch
      this._vFwd.set(0, 0, 1).applyQuaternion(this._qWorld);
      this._vFwd.y *= 0.55;
      if (this._vFwd.lengthSq() < 1e-4) {
        this._vFwd.set(0, 0, 1);
      } else {
        this._vFwd.normalize();
      }

      // Compute horizontal right vector for gentle corner look-ahead
      this._vRight.set(1, 0, 0).applyQuaternion(this._qWorld);
      this._vRight.y = 0;
      if (this._vRight.lengthSq() < 1e-4) {
        this._vRight.crossVectors(this._vWorldUp, this._vFwd);
      }
      this._vRight.normalize();

      // Heroic Descenders / Riders Republic framing with clear front-tire sightline:
      // 2.75m behind (expanding to 3.25m at 70 km/h), +1.48m above bike root
      const baseChaseDist = lerp(2.75, 3.25, speedT);

      // Multi-step lateral bank & obstacle clearance sampling (zero GC allocations)
      let desiredLatPush = 0;
      let desiredLift = 0;
      let desiredDistScale = 1.0;

      const bikeX = this._vTmp.x;
      const bikeY = this._vTmp.y;
      const bikeZ = this._vTmp.z;
      const rx = this._vRight.x;
      const rz = this._vRight.z;
      const chaseImpactDip = clamp(this._camImpactDip, -0.22, 0.06);
      const baseEyeX = bikeX - this._vFwd.x * baseChaseDist;
      const baseEyeY = bikeY - this._vFwd.y * baseChaseDist + 1.48 + this._landingDip * 0.4 + chaseImpactDip;
      const baseEyeZ = bikeZ - this._vFwd.z * baseChaseDist;

      if (this._getGroundHeight) {
        // 3 ray steps between bike and chase camera eye (0.33, 0.66, 1.0)
        for (let step = 1; step <= 3; step++) {
          const frac = step * 0.333333;
          const sx = bikeX + (baseEyeX - bikeX) * frac;
          const sy = bikeY + 1.1 + (baseEyeY - (bikeY + 1.1)) * frac;
          const sz = bikeZ + (baseEyeZ - bikeZ) * frac;

          const gCenter = this._getGroundHeight(sx, sz);
          if (typeof gCenter === 'number' && Number.isFinite(gCenter)) {
            const clearance = gCenter + 0.58 - sy;
            if (clearance > 0) {
              if (clearance > desiredLift) desiredLift = Math.min(clearance, 1.25);
              if (step < 3) {
                desiredDistScale = Math.min(desiredDistScale, 0.72 + frac * 0.16);
              }
            }
          }

          // Check left/right lateral bank height so steep cut-banks or wallrides don't clip the eye
          if (step >= 2) {
            const latProbe = step === 3 ? 1.15 : 0.85;
            const gLeft = this._getGroundHeight(sx - rx * latProbe, sz - rz * latProbe);
            const gRight = this._getGroundHeight(sx + rx * latProbe, sz + rz * latProbe);
            const leftIntrusion =
              typeof gLeft === 'number' && Number.isFinite(gLeft) ? gLeft - (sy - 0.1) : 0;
            const rightIntrusion =
              typeof gRight === 'number' && Number.isFinite(gRight) ? gRight - (sy - 0.1) : 0;
            if (leftIntrusion > 0.25 && leftIntrusion > rightIntrusion) {
              const push = clamp(leftIntrusion * 0.55, 0, 0.85);
              if (push > desiredLatPush) desiredLatPush = push;
              desiredLift = Math.max(desiredLift, Math.min(leftIntrusion * 0.32, 0.65));
            } else if (rightIntrusion > 0.25 && rightIntrusion > leftIntrusion) {
              const push = -clamp(rightIntrusion * 0.55, 0, 0.85);
              if (push < desiredLatPush) desiredLatPush = push;
              desiredLift = Math.max(desiredLift, Math.min(rightIntrusion * 0.32, 0.65));
            }
          }
        }
      }

      // Optional obstacle/tree-trunk clearance callback (zero GC)
      if (this._getObstacleClearance) {
        const obs = this._getObstacleClearance(bikeX, bikeY, bikeZ, baseEyeX, baseEyeY, baseEyeZ, rx, rz);
        if (obs) {
          if (typeof obs.latPush === 'number' && Math.abs(obs.latPush) > Math.abs(desiredLatPush)) {
            desiredLatPush = clamp(obs.latPush, -1.0, 1.0);
          }
          if (typeof obs.distScale === 'number') {
            desiredDistScale = Math.min(desiredDistScale, clamp(obs.distScale, 0.52, 1.0));
          }
          if (typeof obs.lift === 'number') {
            desiredLift = Math.max(desiredLift, clamp(obs.lift, 0, 1.2));
          }
        }
      }

      // Smoothly damp push-in/lift/pull-in (faster in than out to prevent clipping)
      const pushLambda = Math.abs(desiredLatPush) > Math.abs(this._chaseLatPush) ? 14.0 : 5.5;
      const liftLambda = desiredLift > this._chaseHeightLift ? 14.0 : 6.0;
      const distLambda = desiredDistScale < this._chaseDistScale ? 12.0 : 5.0;
      this._chaseLatPush = lerp(this._chaseLatPush, desiredLatPush, dampFactor(pushLambda, dt));
      this._chaseHeightLift = lerp(this._chaseHeightLift, desiredLift, dampFactor(liftLambda, dt));
      this._chaseDistScale = lerp(this._chaseDistScale, desiredDistScale, dampFactor(distLambda, dt));

      const chaseDist = baseChaseDist * this._chaseDistScale;
      const targetPos = this._vPos
        .copy(this._vTmp)
        .addScaledVector(this._vFwd, -chaseDist)
        .addScaledVector(this._vRight, this._chaseLatPush)
        .addScaledVector(this._vWorldUp, 1.48 + this._landingDip * 0.45 + chaseImpactDip + this._chaseHeightLift);

      // v27 Air-Control: smooth landing-slope sightline tilt when airborne (> 0.15s)
      let desiredAirLookDrop = 0;
      if (!st.grounded && this._airTime > 0.15) {
        const airT = clamp((this._airTime - 0.15) / 0.65, 0, 1);
        let heightAboveGround = 0;
        const gBike = this._sampleGroundY(bikeX, bikeZ);
        if (gBike !== null) {
          heightAboveGround = Math.max(0, bikeY - gBike);
        }
        const heightNorm = clamp(heightAboveGround / 3.5, 0, 1);
        desiredAirLookDrop = -lerp(0.35, 0.65, clamp(airT * 0.6 + heightNorm * 0.4, 0, 1)) * airT;
      }
      const airDropLambda = desiredAirLookDrop < this._chaseAirLookDrop ? 6.5 : 8.5;
      this._chaseAirLookDrop = lerp(this._chaseAirLookDrop, desiredAirLookDrop, dampFactor(airDropLambda, dt));

      const targetLook = this._vLook
        .copy(this._vTmp)
        .addScaledVector(this._vWorldUp, 1.05 + this._landingDip * 0.16 + chaseImpactDip * 0.35 + this._chaseAirLookDrop)
        .addScaledVector(this._vFwd, 6.5)
        .addScaledVector(this._vRight, st.steerAngle * 0.55);

      if (this.track && typeof this.track.getTrackCenterAtZ === 'function') {
        const aheadZ = (st.hasPos ? st.posZ : bikeZ) + 14;
        const apexCenterX = this.track.getTrackCenterAtZ(aheadZ);
        if (typeof apexCenterX === 'number' && Number.isFinite(apexCenterX)) {
          const apexBlend = clamp(0.12 + Math.abs(st.steerAngle) * 0.45, 0, 0.35);
          targetLook.x = lerp(targetLook.x, apexCenterX, apexBlend);
        }
      }

      if (!this._cameraInitialized || this._prevCameraMode !== 'chase') {
        this._chasePos.copy(targetPos);
        this._chaseLook.copy(targetLook);
        this._cameraInitialized = true;
      } else {
        const posAlpha = dampFactor(8.5, dt);
        const lookAlpha = dampFactor(11.5, dt);
        this._chasePos.lerp(targetPos, posAlpha);
        this._chaseLook.lerp(targetLook, lookAlpha);
      }
      this._prevCameraMode = 'chase';

      // Subtle landing/impact trauma shake in camera-local right/up basis (zero GC)
      const shakeAmt = this._trauma * this._trauma * 0.085;
      const sx = shakeAmt > 0.0005 ? Math.sin(this._shakeTime * 57.1) * shakeAmt : 0;
      const sy = shakeAmt > 0.0005 ? Math.cos(this._shakeTime * 49.3) * shakeAmt : 0;

      this._vDir.subVectors(this._chaseLook, this._chasePos);
      if (this._vDir.lengthSq() > 1e-6) {
        this._vDir.normalize();
        this._vTmp2.crossVectors(this._vDir, this._vWorldUp);
        if (this._vTmp2.lengthSq() > 1e-6) {
          this._vTmp2.normalize();
        } else {
          this._vTmp2.copy(this._vRight);
        }
        this._vUp.crossVectors(this._vTmp2, this._vDir).normalize();
      } else {
        this._vTmp2.copy(this._vRight);
        this._vUp.copy(this._vWorldUp);
      }

      const camX = this._chasePos.x + this._vTmp2.x * sx + this._vUp.x * sy;
      let camY = this._chasePos.y + this._vTmp2.y * sx + this._vUp.y * sy;
      const camZ = this._chasePos.z + this._vTmp2.z * sx + this._vUp.z * sy;
      if (this._getGroundHeight) {
        const groundY = this._getGroundHeight(camX, camZ);
        if (typeof groundY === 'number' && Number.isFinite(groundY)) {
          const minCamY = groundY + 0.55;
          if (camY < minCamY) {
            camY = minCamY;
            this._chasePos.y = Math.max(this._chasePos.y, minCamY);
          }
        }
      }

      // v27 Air-Control: subtle cinematic Chase bank (~16.5% of airRoll, smoothed, max ±0.10 rad)
      const targetAirBank = !st.grounded
        ? clamp(st.airRoll * 0.165, -0.10, 0.10)
        : 0;
      const bankLambda = !st.grounded ? 8.0 : 10.0;
      this._chaseAirRoll = lerp(this._chaseAirRoll, targetAirBank, dampFactor(bankLambda, dt));

      this._vUp.copy(this._vWorldUp);
      if (Math.abs(this._chaseAirRoll) > 0.0002) {
        this._vUp.addScaledVector(this._vTmp2, Math.sin(this._chaseAirRoll)).normalize();
      }

      camera.position.set(camX, camY, camZ);
      camera.up.copy(this._vUp);
      camera.lookAt(this._chaseLook);
      return;
    }

    // ─── FPV Helmet Camera Mode ─────────────────────────────────
    // Keep horizontal right vector synced with bike heading (zero GC) so
    // positional mountain creek stereo panning rotates accurately in FPV.
    this._vRight.set(1, 0, 0).applyQuaternion(this._qWorld);
    this._vRight.y = 0;
    if (this._vRight.lengthSq() < 1e-4) {
      this._vFwd.set(0, 0, 1).applyQuaternion(this._qWorld);
      this._vRight.crossVectors(this._vWorldUp, this._vFwd);
      this._vRight.y = 0;
    }
    if (this._vRight.lengthSq() > 1e-6) {
      this._vRight.normalize();
    } else {
      this._vRight.set(1, 0, 0);
    }

    let hasPose = false;
    if (bikeRig && typeof bikeRig.getFPVCameraPose === 'function') {
      const pose = bikeRig.getFPVCameraPose();
      if (pose) {
        const p = pose.position || pose.pos;
        const t = pose.lookAt || pose.target;
        if (p) {
          this._vPos.set(
            Array.isArray(p) ? p[0] : p.x || 0,
            Array.isArray(p) ? p[1] : p.y || 0,
            Array.isArray(p) ? p[2] : p.z || 0
          );
          if (group) this._vPos.applyMatrix4(group.matrixWorld);
          hasPose = true;
        }
        if (t && hasPose) {
          this._vLook.set(
            Array.isArray(t) ? t[0] : t.x || 0,
            Array.isArray(t) ? t[1] : t.y || 0,
            Array.isArray(t) ? t[2] : t.z || 0
          );
          if (group) this._vLook.applyMatrix4(group.matrixWorld);
        } else if (pose.direction && hasPose) {
          const d = pose.direction;
          this._vDir.set(
            Array.isArray(d) ? d[0] : d.x || 0,
            Array.isArray(d) ? d[1] : d.y || 0,
            Array.isArray(d) ? d[2] : d.z || 1
          );
          if (group) this._vDir.transformDirection(group.matrixWorld);
          this._vLook.copy(this._vPos).addScaledVector(this._vDir, 5.0);
        } else if (hasPose) {
          this._vDir.set(0, -0.18, 1).normalize();
          if (group) this._vDir.transformDirection(group.matrixWorld);
          this._vLook.copy(this._vPos).addScaledVector(this._vDir, 5.0);
        }
      }
    }

    if (!hasPose) {
      // Lower chin/chest-mount fallback directly over APEX DH-29 cockpit (+Z forward)
      this._vPos.set(0, 1.39, 0.02);
      this._vLook.set(0, 1.04, 5.0);
      if (group) {
        this._vPos.applyMatrix4(group.matrixWorld);
        this._vLook.applyMatrix4(group.matrixWorld);
      }
    } else if (group) {
      // Nudge rig helmet pose slightly lower & closer to bars for authentic chin/chest-mount GoPro framing
      this._vTmp2.set(0, -0.075, 0.055).transformDirection(group.matrixWorld);
      this._vPos.addScaledVector(this._vTmp2, 0.093);
    }

    // ─── Chin/Chest-Mount Gaze Stabilization (Steep Chutes Feel Vertical) ─
    this._vDir.subVectors(this._vLook, this._vPos);
    const dist = this._vDir.length();
    if (dist > 0.001) {
      this._vDir.divideScalar(dist);
      const horizLen = Math.sqrt(this._vDir.x * this._vDir.x + this._vDir.z * this._vDir.z);
      const currentPitch = Math.atan2(this._vDir.y, Math.max(horizLen, 1e-4));

      // Gentle horizon stabilization on mild grades, but let steep chutes pitch down
      // so vertical drops look genuinely steep and fast.
      const downSlopeFactor = clamp(
        (-currentPitch - 0.06) / 0.25 + (-st.slope) * 1.4,
        0,
        1
      );
      const liftRad = lerp(0.055, 0.025, downSlopeFactor);
      const targetBrakeDive = clamp(st.brakeDive, 0, 1.0);
      this._camBrakeDive = lerp(this._camBrakeDive, targetBrakeDive, dampFactor(10.0, dt));
      const brakeDivePitch = -this._camBrakeDive * 0.025;
      const newPitch = clamp(currentPitch + liftRad + brakeDivePitch, -0.72, 0.42);

      const cosP = Math.cos(newPitch);
      const sinP = Math.sin(newPitch);
      const invH = horizLen > 1e-4 ? 1 / horizLen : 0;
      const hx = this._vDir.x * invH;
      const hz = this._vDir.z * invH;

      this._vDir.set(hx * cosP, sinP, hz * cosP);
      this._vLook.set(
        this._vPos.x + this._vDir.x * dist,
        this._vPos.y + this._vDir.y * dist,
        this._vPos.z + this._vDir.z * dist
      );
    } else {
      this._vDir.set(0, 0, 1);
    }

    // ─── Acceleration / Braking Longitudinal Dolly-Pull ─────────
    // Pull back slightly on acceleration / high speed to frame bars & whip peripheral rush;
    // lean subtly forward into the cockpit under heavy braking.
    const brakePush = st.brake > 0.08 ? st.brake * 0.095 : 0;
    const accelPull = this._accelSmoothed > 0 ? -clamp(this._accelSmoothed / 32, 0, 0.11) : 0;
    const speedPull = -0.045 * fovCurve;
    const targetDolly = clamp(brakePush + accelPull + speedPull, -0.15, 0.105);
    this._dollyOffset = lerp(this._dollyOffset, targetDolly, dampFactor(7.5, dt));

    // ─── Multi-Frequency GoPro Trail-Chatter (11 + 23 + 37 Hz) ───
    let surfaceRoughness = 0.78;
    if (st.surface === 'rock' || st.surface === 'rock_garden') surfaceRoughness = 1.55;
    else if (st.surface === 'dirt') surfaceRoughness = 0.96;
    else if (st.surface === 'wood' || st.surface === 'wallride') surfaceRoughness = 0.62;

    const suspVelNorm = clamp(this._suspVelSmoothed / 3.2, 0, 1.15);
    const groundShakeScale = st.grounded
      ? clamp(speedNorm * speedNorm * surfaceRoughness + suspVelNorm * 0.55, 0, 2.2)
      : 0; // Calm & weightless while airborne

    const t = this._shakeTime;
    const baseAmp = 0.0115;
    const hx11 = Math.sin(t * 69.115);
    const hx23 = Math.sin(t * 144.513 + 1.3);
    const hx37 = Math.cos(t * 232.478 + 2.7);
    const hy11 = Math.cos(t * 69.115 + 0.8);
    const hy23 = Math.sin(t * 144.513 + 2.1);
    const hy37 = Math.sin(t * 232.478 + 0.4);

    const chatterX = (hx11 * 0.50 + hx23 * 0.32 + hx37 * 0.18) * baseAmp * groundShakeScale;
    const chatterY = (hy11 * 0.48 + hy23 * 0.34 + hy37 * 0.18) * baseAmp * 1.18 * groundShakeScale;

    // Punchy damped landing / impact trauma jolt
    const traumaSq = this._trauma * this._trauma;
    const traumaX = Math.sin(t * 61.7) * traumaSq * 0.062;
    const traumaY = Math.cos(t * 53.3) * traumaSq * 0.072;

    // Keep horizon largely stable with smoothly damped berm-carve bank lean (~36% of bike roll)
    // + subtle GoPro roll micro-jitter & handlebar chatter tremor (±0.012 rad max)
    this._vUp.copy(this._vWorldUp);
    if (group) {
      this._vTmp2.set(0, 1, 0).applyQuaternion(this._qWorld);
      const desiredRightLean = clamp(this._vTmp2.dot(this._vRight), -0.85, 0.85) * 0.36;
      this._fpvBankRoll = lerp(this._fpvBankRoll, desiredRightLean, dampFactor(7.5, dt));
      if (Math.abs(this._fpvBankRoll) > 0.0002) {
        this._vUp.addScaledVector(this._vRight, this._fpvBankRoll).normalize();
      }
    } else {
      this._fpvBankRoll = lerp(this._fpvBankRoll, 0, dampFactor(7.5, dt));
    }
    const barTwitchTremor = st.grounded ? clamp(st.barTwitch * 0.10, -0.012, 0.012) : 0;
    const rollJitter = (hx11 * 0.55 + hy23 * 0.45) * 0.0065 * groundShakeScale + barTwitchTremor;
    if (Math.abs(rollJitter) > 0.0001) {
      this._vUp.addScaledVector(this._vRight, rollJitter).normalize();
    }

    // Build orthonormal camera-local right (_vTmp2) and up (_vRear) basis vectors (zero GC)
    // so chatter/trauma never turn lateral shake into fore/aft surge on yawed switchbacks.
    this._vTmp2.crossVectors(this._vDir, this._vUp);
    if (this._vTmp2.lengthSq() > 1e-6) {
      this._vTmp2.normalize();
    } else {
      this._vTmp2.copy(this._vRight);
    }
    this._vRear.crossVectors(this._vTmp2, this._vDir).normalize();

    const posShakeX = chatterX + traumaX;
    const posShakeY = chatterY + traumaY;
    const yawTremorOffset = clamp(barTwitchTremor * 0.65, -0.012, 0.012) * Math.max(dist, 1.0);
    const lookShakeX = chatterX * 0.45 + traumaX * 0.65 + yawTremorOffset;
    const lookShakeY = chatterY * 0.4 + traumaY * 0.65;
    const fpvImpactDip = clamp(this._camImpactDip * 0.64, -0.14, 0.04);

    // Apply longitudinal dolly-pull, landing dip, brake dive, and camera-local shakes to FPV camera
    camera.position.set(
      this._vPos.x + this._vDir.x * this._dollyOffset + this._vTmp2.x * posShakeX + this._vRear.x * posShakeY,
      this._vPos.y + this._vDir.y * this._dollyOffset + this._landingDip + fpvImpactDip + this._vTmp2.y * posShakeX + this._vRear.y * posShakeY,
      this._vPos.z + this._vDir.z * this._dollyOffset + this._vTmp2.z * posShakeX + this._vRear.z * posShakeY
    );
    camera.up.copy(this._vUp);
    camera.lookAt(
      this._vLook.x + this._vTmp2.x * lookShakeX + this._vRear.x * lookShakeY,
      this._vLook.y + this._landingDip * 0.35 + fpvImpactDip * 0.45 + this._vTmp2.y * lookShakeX + this._vRear.y * lookShakeY,
      this._vLook.z + this._vTmp2.z * lookShakeX + this._vRear.z * lookShakeY
    );

    // Do NOT copy FPV helmet pose into _chasePos: chase snaps cleanly behind the rider
    // on mode switch so toggling FPV -> Chase never interpolates through the rider's head.
    this._prevCameraMode = 'fpv';
    this._cameraInitialized = true;
  }

  // ═══════════════════════════════════════════════════════════════
  //  PROCEDURAL WEB AUDIO UPDATE
  // ═══════════════════════════════════════════════════════════════
  _setAudioTarget(param, val, now, tau, eps = 0.0005) {
    if (!param) return;
    if (param._lastTargetVal !== undefined && Math.abs(val - param._lastTargetVal) <= eps) return;
    param._lastTargetVal = val;
    param.setTargetAtTime(val, now, tau);
  }

  _updateAudio(dt, st, cameraMode = 'fpv') {
    if (this._muted || this._suspended || !this._ctx || !this._audioReady || this._ctx.state !== 'running') return;
    try {
      const ctx = this._ctx;
      const now = ctx.currentTime;
      const speedNorm = clamp(st.speedKmh / 65, 0, 1.3);

      const amb = this._ambientVolume;
      const sfx = this._sfxVolume;

      // Load-dependent grip factors: railing a loaded berm or landing hard swells tire bite
      const lateralLoad = clamp(Math.abs(st.roll) * 1.15 + st.cornerLoad01, 0, 1.35);
      const suspLoad = clamp((st.frontSuspComp + st.rearSuspComp) * 0.65, 0, 1.25);
      const rearLoadNorm = clamp(st.tireLoadRear / 1.4, 0, 1.35);
      const tireLoadBoost = 1.0 + lateralLoad * 0.42 + suspLoad * 0.28 + rearLoadNorm * 0.14;

      // 1. Tire-on-Dirt / Gravel / Rock / Wood / Wallride Rolling Hiss
      if (st.crashed || !st.grounded || st.surface === 'airborne' || st.speedKmh < 1.5) {
        this._setAudioTarget(this._tireGain.gain, 0, now, 0.05);
        this._setAudioTarget(this._rockRattleGain.gain, 0, now, 0.04);
        this._setAudioTarget(this._gritLfoGain.gain, 0, now, 0.04);
        this._setAudioTarget(this._woodResGain.gain, 0, now, 0.04);
        if (this._wallResLfoGain) this._setAudioTarget(this._wallResLfoGain.gain, 0, now, 0.04);
        if (this._driftSkidGain) this._setAudioTarget(this._driftSkidGain.gain, 0, now, 0.045);
        this._chainSlapTimer = 0;
      } else {
        const baseTireGain = clamp(speedNorm * 0.24 * tireLoadBoost, 0, 0.36) * sfx;
        let freq = 520 + st.speedKmh * 18 + lateralLoad * 240 + suspLoad * 180;
        let q = 1.05 + lateralLoad * 0.35;
        let rockGain = 0;
        let woodGain = 0;
        let wallLfoGain = 0;

        const isRockSurface = st.surface === 'rock' || st.surface === 'rock_garden';
        const isRoughTerrain =
          isRockSurface ||
          st.surface === 'rough' ||
          st.surface === 'chatter' ||
          st.surface === 'offtrack';

        if (isRockSurface) {
          freq = 920 + st.speedKmh * 28 + lateralLoad * 260 + suspLoad * 190;
          q = 1.65 + lateralLoad * 0.3;
          rockGain = baseTireGain * 0.72;
          this._setAudioTarget(this._gritLfo.frequency, 18 + st.speedKmh * 0.9, now, 0.05);
          this._setAudioTarget(this._gritLfoGain.gain, rockGain * 0.55, now, 0.05);

          // Subtle metallic chain-slap clicks on rocky chatter
          if (st.speedKmh > 14) {
            this._chainSlapTimer -= dt;
            if (this._chainSlapTimer <= 0) {
              const slapIntensity = clamp(speedNorm * 0.75 + Math.random() * 0.25, 0.2, 0.95);
              this._triggerChainSlap(slapIntensity);
              this._chainSlapTimer = lerp(0.38, 0.14, clamp((st.speedKmh - 14) / 46, 0, 1)) * (0.7 + Math.random() * 0.65);
            }
          }
        } else if (st.surface === 'wallride') {
          // Hollow wooden board rumble with resonant thump modulation
          freq = 310 + st.speedKmh * 9 + lateralLoad * 140 + suspLoad * 120;
          q = 2.2;
          woodGain = baseTireGain * 1.08;
          this._setAudioTarget(this._woodResFilter.frequency, 148 + st.speedKmh * 2.0 + suspLoad * 28, now, 0.06);
          this._setAudioTarget(this._woodResFilter.Q, 7.2, now, 0.06);
          if (this._wallResLfo) {
            this._setAudioTarget(this._wallResLfo.frequency, 14 + st.speedKmh * 0.48, now, 0.06);
          }
          wallLfoGain = woodGain * 0.42;
          this._setAudioTarget(this._gritLfoGain.gain, 0, now, 0.04);
          this._chainSlapTimer = 0;
        } else if (st.surface === 'wood') {
          freq = 360 + st.speedKmh * 10 + lateralLoad * 140 + suspLoad * 110;
          q = 2.0;
          woodGain = baseTireGain * 0.88;
          this._setAudioTarget(this._woodResFilter.frequency, 175 + st.speedKmh * 2.2 + suspLoad * 22, now, 0.06);
          this._setAudioTarget(this._woodResFilter.Q, 6.5, now, 0.06);
          if (this._wallResLfo) {
            this._setAudioTarget(this._wallResLfo.frequency, 11 + st.speedKmh * 0.32, now, 0.06);
          }
          wallLfoGain = woodGain * 0.22;
          this._setAudioTarget(this._gritLfoGain.gain, 0, now, 0.04);
          this._chainSlapTimer = 0;
        } else {
          this._setAudioTarget(this._gritLfoGain.gain, 0, now, 0.04);
          this._chainSlapTimer = 0;
        }

        // Tactile handlebar-chatter chain-slap / derailleur clatter on rock gardens & off-line chatter
        const absBarTwitch = Math.abs(st.barTwitch);
        if (st.speedKmh > 8 && absBarTwitch > 0.035 && (isRoughTerrain || absBarTwitch > 0.085)) {
          const twitchIntensity = clamp((absBarTwitch - 0.035) / 0.14, 0.25, 1.0);
          this._triggerChainSlap(twitchIntensity);
        }

        this._tireFilter.frequency.setTargetAtTime(clamp(freq, 220, 3600), now, 0.05);
        this._tireFilter.Q.setTargetAtTime(clamp(q, 0.8, 3.5), now, 0.05);
        this._setAudioTarget(this._tireGain.gain, baseTireGain, now, 0.05);
        this._setAudioTarget(this._rockRattleGain.gain, rockGain, now, 0.05);
        this._setAudioTarget(this._woodResGain.gain, woodGain, now, 0.05);
        if (this._wallResLfoGain) {
          this._setAudioTarget(this._wallResLfoGain.gain, wallLfoGain, now, 0.05);
        }

        // 1b. Dedicated Lateral Drift / Berm-Bite Gravel Skid Layer (combined-slip, rear load & suspension modulated)
        if (this._driftSkidGain && this._driftSkidFilter) {
          const steerCarve =
            st.speedKmh > 16 ? clamp((Math.abs(st.steerAngle) - 0.24) / 0.45, 0, 1) * 0.72 : 0;
          const slipNorm = clamp((st.lateralSlip - 0.35) / 2.2, 0, 1);
          const rearSlipNorm = clamp(Math.abs(st.rearSlipAngle) / 0.42, 0, 1);
          const bermLoad = clamp(lateralLoad * 0.65, 0, 0.85);
          const driftFactor = clamp(Math.max(st.drift, slipNorm, rearSlipNorm, steerCarve, bermLoad), 0, 1);
          if (driftFactor > 0.03 && st.speedKmh > 6) {
            const skidSpeed = clamp((st.speedKmh - 6) / 36, 0.15, 1.0);
            const biteBoost = 1.0 + lateralLoad * 0.32 + suspLoad * 0.24 + rearLoadNorm * 0.22;
            let skidFreq =
              920 +
              driftFactor * 520 +
              rearSlipNorm * 280 +
              st.speedKmh * 6 +
              lateralLoad * 220 +
              suspLoad * 140 +
              rearLoadNorm * 110;
            let skidQ = 2.0 + lateralLoad * 0.35 + rearSlipNorm * 0.25;
            let skidScale = 0.24;
            if (isRockSurface) {
              skidFreq = 1520 + driftFactor * 640 + rearSlipNorm * 240 + suspLoad * 180 + rearLoadNorm * 95;
              skidQ = 2.6;
              skidScale = 0.20;
            } else if (st.surface === 'wood' || st.surface === 'wallride') {
              skidFreq = 640 + driftFactor * 340 + lateralLoad * 140 + rearSlipNorm * 160;
              skidQ = 3.0;
              skidScale = 0.17;
            }
            const skidVol = clamp(driftFactor * skidSpeed * skidScale * biteBoost, 0, 0.36) * sfx;
            this._driftSkidFilter.frequency.setTargetAtTime(clamp(skidFreq, 420, 3200), now, 0.05);
            this._driftSkidFilter.Q.setTargetAtTime(clamp(skidQ, 1.0, 4.0), now, 0.05);
            this._setAudioTarget(this._driftSkidGain.gain, skidVol, now, 0.045);
          } else {
            this._setAudioTarget(this._driftSkidGain.gain, 0, now, 0.055);
          }
        }
      }

      // 2. Crisp Percussive Rear Freehub Pawl Clicks (rate capped at 1.45 for punchy DH hub)
      // Mid-air freehub boost (~1.35x, smoothly ramped) when airborne above 6 m/s
      const airHubBoost = !st.grounded && st.speedMs > 6 ? 1.35 : 1.0;
      const coasting = !st.crashed && !st.pedaling && st.speedKmh > 6;
      if (coasting && this._hubSrc) {
        const hubRate = clamp(0.45 + (st.speedKmh / 65) * 1.0, 0.45, 1.45);
        const hubVol = clamp(((st.speedKmh - 6) / 42) * 0.14, 0.018, 0.16) * airHubBoost * sfx;
        this._hubSrc.playbackRate.setTargetAtTime(hubRate, now, 0.04);
        this._setAudioTarget(this._hubFilter.frequency, 1850 + hubRate * 720, now, 0.05);
        this._setAudioTarget(this._hubGain.gain, hubVol, now, airHubBoost > 1.0 ? 0.08 : 0.04);
      } else if (this._hubGain) {
        this._setAudioTarget(this._hubGain.gain, 0, now, 0.04);
      }

      // 3. High-Speed Wind Rush (tamed ceiling so freehub, rock rattle, tire scrub & chain slap cut through)
      const isFpv = cameraMode === 'fpv';
      const windSpeedFactor = clamp((st.speedKmh - 22) / 54, 0, 1.3);
      const highSpeedSurge = clamp((st.speedKmh - 48) / 38, 0, 1);
      const airBoost = !st.grounded ? 1.24 : 1.0;
      const fpvWindBoost = isFpv ? 1.14 + highSpeedSurge * 0.12 : 1.0;
      const procWindScale = this._windLoopsStarted ? 0.55 : 1.0;
      const windVol = clamp(
        (Math.pow(windSpeedFactor, 2.5) * 0.13 + highSpeedSurge * highSpeedSurge * 0.05) * airBoost * fpvWindBoost,
        0,
        isFpv ? 0.24 : 0.20
      ) * procWindScale * sfx;
      const windCutoff = clamp(
        210 + st.speedKmh * (isFpv ? 16 : 12) * (st.grounded ? 1 : 1.18) + highSpeedSurge * (isFpv ? 280 : 120),
        210,
        isFpv ? 1850 : 1500
      );
      this._setAudioTarget(this._windFilter.frequency, windCutoff, now, 0.065);
      this._setAudioTarget(this._windGain.gain, windVol, now, 0.065);

      // 3b. Alpine Pine Forest Wind Bed (always alive at 0 km/h, gently ducks at high speed)
      if (this._alpineWindGain && this._alpineWindFilter) {
        const ambientSpeed = clamp(st.speedKmh / 65, 0, 1.2);
        const alpineHighDuck = 1 - highSpeedSurge * 0.36;
        const alpineProcScale = this._windLoopsStarted ? 0.45 : 1.0;
        const alpineVol = clamp(
          (0.042 + ambientSpeed * 0.068 + (!st.grounded ? 0.02 : 0)) * alpineHighDuck,
          0.036,
          0.12
        ) * alpineProcScale * amb;
        const alpineCutoff = clamp(310 + ambientSpeed * 520 + (!st.grounded ? 100 : 0), 280, 1020);
        this._setAudioTarget(this._alpineWindGain.gain, alpineVol, now, 0.18);
        this._setAudioTarget(this._alpineWindFilter.frequency, alpineCutoff, now, 0.18);
      }

      // 3b-ii. Studio Sample Alpine Wind Loops (crossfade light breeze <-> heavy rush) + Gust One-Shots
      if (this._windLoopsStarted) {
        const heavyT = clamp((st.speedMs - 6) / 18 + (!st.grounded ? 0.28 : 0), 0, 1);
        const lightTarget = clamp(lerp(0.11, 0.055, heavyT) * (isFpv ? 1.08 : 0.95), 0.03, 0.16) * amb;
        const heavyTarget = clamp(heavyT * heavyT * 0.20 * (isFpv ? 1.12 : 0.92), 0, 0.24) * amb;
        if (this._windLightGain) {
          this._setAudioTarget(this._windLightGain.gain, lightTarget, now, 0.18);
        }
        if (this._windHeavyGain) {
          this._setAudioTarget(this._windHeavyGain.gain, heavyTarget, now, 0.14);
        }
      }
      this._windGustCooldown = Math.max(0, this._windGustCooldown - dt);
      if (
        !st.crashed &&
        this._windGustCooldown <= 0 &&
        (this._airTime > 0.65 || st.speedMs > 21)
      ) {
        const gustPlayed = this._playSample('windGust', {
          volume: this._airTime > 0.65 ? 0.22 : 0.16,
          rate: 0.92 + Math.random() * 0.18,
          rateJitter: 0.04,
          bus: 'ambient',
        });
        if (gustPlayed) {
          this._windGustCooldown = 6.0 + Math.random() * 6.0;
        }
      }

      // 3c. Positional Alpine Creek / Stream Audio (anchored under the wooden bridge)
      if (this._creekMixGain) {
        const px = st.hasPos ? st.posX : this._vTmp ? this._vTmp.x : 0;
        const pz = st.hasPos ? st.posZ : this._vTmp ? this._vTmp.z : 0;
        const dx = this._creekX - px;
        const dz = this._creekZ - pz;
        const distSq = dx * dx + dz * dz;
        const dist = Math.sqrt(distSq);
        // Smooth distance attenuation: audible from ~60m away, rushes loudest on the bridge
        const creekProx = clamp(1.0 - dist / 60.0, 0, 1);
        const creekVol = clamp(creekProx * creekProx * 0.55 + (dist < 16 ? (1 - dist / 16) * 0.15 : 0), 0, 0.65) * amb;
        this._setAudioTarget(this._creekMixGain.gain, creekVol, now, 0.08);
        if (this._creekLowFilter) {
          this._setAudioTarget(this._creekLowFilter.frequency, 340 + creekProx * 260, now, 0.1);
        }
        if (this._creekHighFilter) {
          this._setAudioTarget(this._creekHighFilter.frequency, 1650 + creekProx * 620, now, 0.1);
        }
        if (this._creekPanner) {
          // Project creek offset onto bike/camera right vector for spatial sweep when crossing
          const rx = this._vRight ? this._vRight.x : 1;
          const rz = this._vRight ? this._vRight.z : 0;
          const lateral = dx * rx + dz * rz;
          const pan = clamp(lateral / (dist + 6.0) * 1.4, -0.95, 0.95);
          this._setAudioTarget(this._creekPanner.pan, pan, now, 0.08);
        }
      }

      // 4. Hydraulic Disc Brake Friction Hiss & Split Front/Rear Rotor/Skid Layers (v36)
      const effectiveBrake = Math.max(st.brake, st.brakeFront, st.brakeRear);
      if (!st.crashed && effectiveBrake > 0.06 && st.speedKmh > 7 && st.grounded) {
        const rawBrake = clamp((effectiveBrake - 0.06) / 0.94, 0, 1);
        const speedFactor = clamp(st.speedKmh / 45, 0.2, 1);
        const frontLevel = st.brakeFront > 0 ? st.brakeFront : st.brake * 0.55;
        const rearLevel = st.brakeRear > 0 ? st.brakeRear : st.brake * 0.45;
        const frontWashBoost = st.frontWashout01 > 0.3
          ? 1.0 + clamp((st.frontWashout01 - 0.3) / 0.7, 0, 1) * 1.15
          : 1.0;

        // Subtle rotor-pad whisper during light trail-braking, ramping cleanly into full friction
        const brakeIntensity = clamp(Math.pow(rawBrake, 1.35) * speedFactor, 0, 1);
        const whisperFloor = clamp(rawBrake * 0.18 * speedFactor, 0, 0.06);
        const padIntensity = Math.max(brakeIntensity, whisperFloor);
        const driftDuck = st.drift > 0.15 ? 0.55 : 1.0;

        // Front rotor bias shifts the hiss & squeal higher and sharper
        const frontBias = clamp(frontLevel / Math.max(0.05, effectiveBrake), 0, 1);
        this._setAudioTarget(this._brakeGain.gain, padIntensity * 0.155 * driftDuck * sfx, now, 0.04);
        this._setAudioTarget(this._brakeFilter.frequency, 
          1750 + brakeIntensity * 1150 + frontBias * 420, now, 0.05
        );
        if (this._brakeHissGain && this._brakeHissFilter) {
          const frontHissGain = padIntensity * 0.115 * (0.75 + frontBias * 0.55) * frontWashBoost * driftDuck * sfx;
          this._brakeHissGain.gain.setTargetAtTime(clamp(frontHissGain, 0, 0.26 * sfx), now, 0.035);
          this._setAudioTarget(this._brakeHissFilter.frequency, 
            3100 + brakeIntensity * 1250 + frontBias * 650 + (frontWashBoost - 1.0) * 520, now, 0.045
          );
        }
        const rotorMod = Math.sin(this._shakeTime * (19 + st.speedKmh * 0.35));
        const modPulse = 0.5 + 0.5 * rotorMod;
        const squeakFreq = 2280 + st.speedKmh * 11 + frontBias * 380 + (frontWashBoost - 1.0) * 420 + rotorMod * 18;
        this._setAudioTarget(this._brakeSquealOsc.frequency, squeakFreq, now, 0.045);
        if (this._brakeSquealFilter) {
          this._setAudioTarget(this._brakeSquealFilter.frequency, squeakFreq, now, 0.045);
        }
        const squealGain =
          brakeIntensity *
          brakeIntensity *
          (0.022 + modPulse * 0.012) *
          (0.7 + frontBias * 0.6) *
          frontWashBoost *
          driftDuck *
          sfx;
        this._brakeSquealGain.gain.setTargetAtTime(clamp(squealGain, 0, 0.095 * sfx), now, 0.04);

        // v36 Rear tire lockup gritty gravel/dirt cuttie skid (brakeRear + rearLock01 > 0.35)
        if (this._rearLockGain && this._rearLockFilter) {
          if (rearLevel > 0.08 && st.rearLock01 > 0.35) {
            const lockNorm = clamp((st.rearLock01 - 0.35) / 0.65, 0, 1);
            const skidVol = clamp(rearLevel * (0.45 + lockNorm * 0.75) * speedFactor * 0.24, 0, 0.30) * sfx;
            const skidFreq = 520 + st.speedKmh * 4.5 + lockNorm * 240;
            this._rearLockFilter.frequency.setTargetAtTime(clamp(skidFreq, 380, 1180), now, 0.04);
            this._setAudioTarget(this._rearLockFilter.Q, 1.3 + lockNorm * 0.65, now, 0.04);
            this._setAudioTarget(this._rearLockGain.gain, skidVol, now, 0.035);
          } else {
            this._setAudioTarget(this._rearLockGain.gain, 0, now, 0.05);
          }
        }
      } else {
        this._setAudioTarget(this._brakeGain.gain, 0, now, 0.04);
        if (this._brakeHissGain) this._setAudioTarget(this._brakeHissGain.gain, 0, now, 0.04);
        this._setAudioTarget(this._brakeSquealGain.gain, 0, now, 0.04);
        if (this._rearLockGain) this._setAudioTarget(this._rearLockGain.gain, 0, now, 0.05);
      }

      // 4b. v36 Handlebar / Spoke Wobble Rattle (bandpass noise modulated at wobblePhase)
      if (this._wobbleGain && this._wobbleFilter) {
        if (!st.crashed && st.grounded && st.wobbleAmp > 0.18 && st.speedKmh > 5) {
          const wobbleNorm = clamp((st.wobbleAmp - 0.18) / 0.82, 0, 1);
          const phaseMod = 0.42 + 0.58 * Math.abs(Math.sin(st.wobblePhase));
          const wobbleVol = clamp(wobbleNorm * 0.16 * phaseMod, 0, 0.19) * sfx;
          const wobbleFreq = 1360 + wobbleNorm * 640 + Math.sin(st.wobblePhase) * 280;
          this._wobbleFilter.frequency.setTargetAtTime(clamp(wobbleFreq, 900, 2600), now, 0.025);
          this._setAudioTarget(this._wobbleGain.gain, wobbleVol, now, 0.02);
        } else {
          this._setAudioTarget(this._wobbleGain.gain, 0, now, 0.05);
        }
      }

      // 5. 7-Speed Cassette Gear-Shift Clunks & Warm Drivetrain Pedaling Hum + Chain-Ring Whisper
      if (st.gear !== this._prevGear) {
        if (st.speedKmh > 4 && !st.crashed) {
          this._triggerGearShiftClunk(st.gear, st.gear > this._prevGear);
        }
        this._prevGear = st.gear;
      }
      if (this._drivetrainGain && this._drivetrainOsc && this._drivetrainFilter) {
        if (st.pedaling && st.speedKmh > 2 && st.grounded && !st.crashed) {
          const gearRatio = 0.55 + (st.gear - 1) * 0.11;
          const humFreq = clamp(68 + (st.speedKmh / gearRatio) * 1.15, 72, 165);
          const humVol = clamp(0.008 + speedNorm * 0.014, 0.008, 0.022) * sfx;
          this._setAudioTarget(this._drivetrainOsc.frequency, humFreq, now, 0.06);
          this._setAudioTarget(this._drivetrainFilter.frequency, 210 + humFreq * 1.85, now, 0.06);
          this._setAudioTarget(this._drivetrainGain.gain, humVol, now, 0.06);
          if (this._drivetrainNoiseGain && this._drivetrainNoiseFilter) {
            const cadenceRad = clamp(7.5 + (st.speedKmh / gearRatio) * 0.18, 8.0, 22.0);
            const cadencePulse = 0.55 + 0.45 * Math.sin(this._shakeTime * cadenceRad);
            const chainVol = clamp(0.004 + speedNorm * 0.009, 0.004, 0.013) * cadencePulse * sfx;
            this._setAudioTarget(this._drivetrainNoiseFilter.frequency, 1900 + speedNorm * 650, now, 0.06);
            this._setAudioTarget(this._drivetrainNoiseGain.gain, chainVol, now, 0.05);
          }
        } else {
          this._setAudioTarget(this._drivetrainGain.gain, 0, now, 0.05);
          if (this._drivetrainNoiseGain) this._setAudioTarget(this._drivetrainNoiseGain.gain, 0, now, 0.05);
        }
      }

      // 6. Pedal-surge / freehub re-engagement click
      if (st.pedaling && !this._prevPedaling && st.speedMs > 3.0 && !st.crashed) {
        if (this._simTimeSec - this._lastGearClickTime >= 0.35) {
          this._lastGearClickTime = this._simTimeSec;
          this._playSample('gearClick', {
            isGroup: true,
            volume: 0.20,
            rate: 1.02,
            rateJitter: 0.06,
          });
        }
      }
      this._prevPedaling = st.pedaling;

      // 7. Speed-Gated Surface Granular Crunch & Wood Structure Creaks
      this._woodCreakCooldown = Math.max(0, this._woodCreakCooldown - dt);
      if (!st.crashed && st.grounded && st.surface !== 'airborne' && st.speedMs > 3.5) {
        const surf = st.surface;
        const speedT = clamp((st.speedMs - 3.5) / 18.0, 0, 1);
        const grainInterval = lerp(0.22, 0.095, speedT);
        this._grainTimer -= dt;
        if (this._grainTimer <= 0) {
          this._grainTimer = grainInterval * (0.85 + Math.random() * 0.3);
          const slipBoost = clamp(Math.max(st.drift, st.brake * 0.75, clamp(st.lateralSlip / 2.2, 0, 1)), 0, 1);
          const grainVol = clamp(0.11 + speedT * 0.14 + slipBoost * 0.12, 0.08, 0.36);

          let grainGroup = 'dirtCrunch';
          let grainRate = 0.94 + speedT * 0.18;
          let grainLp = 0;
          if (surf === 'grass' || surf === 'offtrack' || surf === 'meadow') {
            grainGroup = 'grassCrunch';
            grainRate = 0.92 + speedT * 0.16;
          } else if (surf === 'rock' || surf === 'rock_garden') {
            grainGroup = 'rockHit';
            grainRate = 0.96 + speedT * 0.20;
            grainLp = 4200;
          } else if (surf === 'wood' || surf === 'wallride') {
            grainGroup = 'woodHit';
            grainRate = 0.94 + speedT * 0.14;
            grainLp = 3200;
          }

          this._playSample(grainGroup, {
            isGroup: true,
            volume: grainVol,
            rate: grainRate,
            rateJitter: 0.09,
            lowpass: grainLp,
            pan: (Math.random() * 2 - 1) * 0.25,
          });
        }

        if ((surf === 'wood' || surf === 'wallride') && this._woodCreakCooldown <= 0) {
          if (this._playSample('woodCreak', {
            isGroup: true,
            volume: clamp(0.16 + speedT * 0.10, 0.14, 0.28),
            rate: 0.95,
            rateJitter: 0.08,
          })) {
            this._woodCreakCooldown = 1.5 + Math.random() * 1.1;
          }
        }
      } else {
        this._grainTimer = 0;
      }
    } catch {
      // Ignore Web Audio runtime errors
    }
  }

  // ═══════════════════════════════════════════════════════════════
  //  1-DRAW-CALL REAR-WHEEL DIRT ROOST VFX
  // ═══════════════════════════════════════════════════════════════
  _updateRoostVFX(dt, st, bikeRig) {
    if (!this._roostMesh || !this.THREE) return;

    const group = bikeRig ? (bikeRig.group || bikeRig.bikeRoot || null) : null;
    const hardBrake = st.brake > 0.45 && st.speedKmh > 8;
    const shouldEmit = st.grounded && st.surface !== 'airborne' && (st.speedKmh > 18 || hardBrake);

    if (shouldEmit && group) {
      const rate = hardBrake
        ? 46
        : clamp((st.speedKmh - 14) * 1.15, 10, 44);
      this._roostSpawnAccum += dt * rate;

      if (this._roostSpawnAccum >= 1) {
        // Rear tire contact patch in bike local space
        this._vRear.set(0, 0.14, -0.68).applyMatrix4(group.matrixWorld);
        this._vFwd.set(0, 0, 1).applyQuaternion(this._qWorld).normalize();
        this._vRight.set(1, 0, 0).applyQuaternion(this._qWorld).normalize();

        // Pick surface tint
        if (st.surface === 'rock') {
          this._colorTmp.copy(this._colorRock);
        } else if (st.surface === 'wood' || st.surface === 'wallride') {
          this._colorTmp.copy(this._colorWood);
        } else {
          this._colorTmp.lerpColors(this._colorDirt, this._colorMud, Math.random() * 0.65);
        }

        const speedMs = st.speedMs;
        while (this._roostSpawnAccum >= 1) {
          this._roostSpawnAccum -= 1;
          const idx = this._roostCursor;
          this._roostCursor = (this._roostCursor + 1) % ROOST_COUNT;

          const jitterR = (Math.random() - 0.5) * 0.18;
          this._roostPx[idx] = this._vRear.x + this._vRight.x * jitterR;
          this._roostPy[idx] = this._vRear.y + Math.random() * 0.08;
          this._roostPz[idx] = this._vRear.z + this._vRight.z * jitterR;

          const kickBack = (hardBrake ? 3.8 : 2.1) + speedMs * 0.24 + Math.random() * 1.4;
          const kickUp = (hardBrake ? 1.85 : 1.15) + Math.random() * 1.1;
          const sideSpread = (Math.random() - 0.5) * (hardBrake ? 1.9 : 1.15);

          this._roostVx[idx] = -this._vFwd.x * kickBack + this._vRight.x * sideSpread;
          this._roostVy[idx] = kickUp;
          this._roostVz[idx] = -this._vFwd.z * kickBack + this._vRight.z * sideSpread;

          const maxL = 0.36 + Math.random() * 0.32;
          this._roostMaxLife[idx] = maxL;
          this._roostLife[idx] = maxL;
          this._roostBaseScale[idx] = (hardBrake ? 0.48 : 0.30) + Math.random() * 0.32;
          this._roostRotX[idx] = Math.random() * Math.PI * 2;
          this._roostRotY[idx] = Math.random() * Math.PI * 2;
          this._roostSpin[idx] = (Math.random() - 0.5) * 6.5;

          this._roostMesh.setColorAt(idx, this._colorTmp);
        }
        if (this._roostMesh.instanceColor) {
          this._roostMesh.instanceColor.needsUpdate = true;
        }
      }
    } else {
      this._roostSpawnAccum = 0;
    }

    // Integrate active particles (zero allocations)
    const drag = Math.exp(-3.2 * dt);
    let anyDirty = false;
    for (let i = 0; i < ROOST_COUNT; i++) {
      const life = this._roostLife[i];
      if (life <= 0) continue;

      anyDirty = true;
      const nextLife = life - dt;
      this._roostLife[i] = nextLife;

      if (nextLife <= 0) {
        this._mTmp.makeScale(0, 0, 0);
        this._roostMesh.setMatrixAt(i, this._mTmp);
        continue;
      }

      this._roostVx[i] *= drag;
      this._roostVz[i] *= drag;
      this._roostVy[i] += GRAVITY * 0.42 * dt;

      this._roostPx[i] += this._roostVx[i] * dt;
      this._roostPy[i] += this._roostVy[i] * dt;
      this._roostPz[i] += this._roostVz[i] * dt;
      this._roostRotX[i] += this._roostSpin[i] * dt;
      this._roostRotY[i] += this._roostSpin[i] * 0.7 * dt;

      const t = 1 - nextLife / this._roostMaxLife[i]; // 0 -> 1
      // Expand fast, then shrink away cleanly at end of life
      const scaleCurve = t < 0.28 ? lerp(0.35, 1.55, t / 0.28) : lerp(1.55, 0.05, (t - 0.28) / 0.72);
      const s = this._roostBaseScale[i] * scaleCurve;

      this._vTmp.set(this._roostPx[i], this._roostPy[i], this._roostPz[i]);
      this._vEuler.set(this._roostRotX[i], this._roostRotY[i], 0);
      this._qTmp.setFromEuler(this._vEuler);
      this._vScale.set(s, s, s);
      this._mTmp.compose(this._vTmp, this._qTmp, this._vScale);
      this._roostMesh.setMatrixAt(i, this._mTmp);
    }

    if (anyDirty) {
      this._roostMesh.instanceMatrix.needsUpdate = true;
    }
  }

  // ═══════════════════════════════════════════════════════════════
  //  CLEANUP
  // ═══════════════════════════════════════════════════════════════
  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    if (this._uiSfxTimers && this._uiSfxTimers.size > 0) {
      for (const timerId of this._uiSfxTimers) {
        clearTimeout(timerId);
      }
      this._uiSfxTimers.clear();
    }

    // Stop all audio sources & close context
    for (const src of this._noiseSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this._noiseSources.length = 0;

    for (const osc of this._oscillators) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this._oscillators.length = 0;

    this._windLoopsStarted = false;
    this._windLightSrc = null;
    this._windHeavySrc = null;

    // Disconnect and null out all audio nodes & buffers for clean GC
    const nodeKeys = [
      '_masterGain',
      '_masterLowpass',
      '_masterCompressor',
      '_reverbSend',
      '_reverbConvolver',
      '_reverbWetGain',
      '_tireFilter',
      '_tireGain',
      '_rockRattleFilter',
      '_rockRattleGain',
      '_woodResFilter',
      '_woodResGain',
      '_wallResLfo',
      '_wallResLfoGain',
      '_gritLfo',
      '_gritLfoGain',
      '_driftSkidFilter',
      '_driftSkidGain',
      '_hubSrc',
      '_hubFilter',
      '_hubGain',
      '_windFilter',
      '_windGain',
      '_windLightGain',
      '_windHeavyGain',
      '_alpineWindFilter',
      '_alpineWindGain',
      '_alpineWindLfo',
      '_alpineWindLfoGain',
      '_alpineGustFilterLfo',
      '_alpineGustFilterLfoGain',
      '_creekLowFilter',
      '_creekHighFilter',
      '_creekLowGain',
      '_creekHighGain',
      '_creekMixGain',
      '_creekPanner',
      '_creekLfo',
      '_creekLfoGain',
      '_brakeFilter',
      '_brakeGain',
      '_brakeHissFilter',
      '_brakeHissGain',
      '_brakeSquealOsc',
      '_brakeSquealFilter',
      '_brakeSquealGain',
      '_wobbleFilter',
      '_wobbleGain',
      '_rearLockFilter',
      '_rearLockGain',
      '_drivetrainOsc',
      '_drivetrainFilter',
      '_drivetrainGain',
      '_drivetrainNoiseFilter',
      '_drivetrainNoiseGain',
    ];
    for (const key of nodeKeys) {
      const node = this[key];
      if (node) {
        try {
          if (typeof node.disconnect === 'function') node.disconnect();
        } catch {
          // Ignore already-disconnected nodes
        }
        this[key] = null;
      }
    }
    this._whiteBuffer = null;
    this._pinkBuffer = null;
    this._hubBuffer = null;

    if (this._ctx) {
      try {
        if (typeof this._ctx.close === 'function') {
          const p = this._ctx.close();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } catch {
        // Ignore
      }
      this._ctx = null;
    }
    this._audioReady = false;

    // Dispose Three.js VFX resources
    if (this._roostMesh && this.scene) {
      this.scene.remove(this._roostMesh);
    }
    if (this._roostGeo) {
      this._roostGeo.dispose();
      this._roostGeo = null;
    }
    if (this._roostMat) {
      this._roostMat.dispose();
      this._roostMat = null;
    }
    this._roostMesh = null;
  }
}
