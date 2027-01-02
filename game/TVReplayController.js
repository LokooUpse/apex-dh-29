/**
 * TVReplayController.js
 * Standalone, 100% offline Three.js ES module providing a motorsport-style
 * Broadcast TV Replay camera director and self-contained HUD overlay.
 *
 * Compatible with GhostReplaySystem sample tuples:
 *   [t, x, y, z, yaw, pitch, roll, whip/steer, fork, rear, speedMs, (optional) airborne]
 * as well as plain sample objects:
 *   { t, x, y, z, yaw, pitch, roll, steer/whip, fork, rear, speed/speedMs, airborne }
 */

const STYLE_ID = 'apex-tv-replay-style';
const OVERLAY_ID = 'apex-tv-replay-overlay';

const SPEED_OPTIONS = [1, 0.5, 2];
const CAMERA_MODES = ['auto', 'trackside', 'drone', 'low'];
const CAMERA_MODE_LABELS = {
  auto: 'АВТО',
  trackside: 'ТРЕКОВАЯ',
  drone: 'ДРОН',
  low: 'НИЗКАЯ',
};

const FINISH_HOLD_SEC = 1.2;
const SLOW_MO_TARGET = 0.32;
const SLOW_MO_ZONE_PAD_M = 8.0;
const AUTO_SWITCH_MIN_SEC = 4.2;
const AUTO_SWITCH_MAX_SEC = 6.0;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function normalizeAngleDiff(diff) {
  let d = diff % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function lerpAngle(a, b, t) {
  return a + normalizeAngleDiff(b - a) * t;
}

/**
 * Non-uniform Catmull-Rom / cubic Hermite interpolation matching
 * GhostReplaySystem.js so replay motion and jump arcs match 1:1.
 */
function hermiteCatmullRom(sM1, s0, s1, sP1, key, u, hasPrev, hasNext) {
  const p0 = s0[key];
  const p1 = s1[key];
  const h = s1.t - s0.t;
  if (h <= 1e-6) return lerp(p0, p1, u);

  const secant = (p1 - p0) / h;

  let m0;
  if (hasPrev) {
    const hPrev = s0.t - sM1.t;
    m0 = hPrev > 1e-6 ? 0.5 * ((p0 - sM1[key]) / hPrev + secant) : secant;
  } else {
    m0 = secant;
  }

  let m1;
  if (hasNext) {
    const hNext = sP1.t - s1.t;
    m1 = hNext > 1e-6 ? 0.5 * (secant + (sP1[key] - p1) / hNext) : secant;
  } else {
    m1 = secant;
  }

  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;

  return h00 * p0 + h10 * (m0 * h) + h01 * p1 + h11 * (m1 * h);
}

function formatReplayTime(sec) {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}

function safeFinite(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function injectStylesOnce() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
body.apex-tv-replay-active #pink-hud,
body.apex-tv-replay-active #pink-start-overlay,
body.apex-tv-replay-active #pink-start-screen,
body.apex-tv-replay-active #pink-finish-overlay,
body.apex-tv-replay-active #pink-pause-overlay,
body.apex-tv-replay-active #pink-touch-controls {
  display: none !important;
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
}

    #${OVERLAY_ID} {
      position: fixed;
      inset: 0;
      z-index: 950;
      pointer-events: none;
      font-family: 'Inter', 'Segoe UI', -apple-system, BlinkMacSystemFont, sans-serif;
      color: #f4f7fb;
      display: none;
      user-select: none;
      -webkit-user-select: none;
    }
    #${OVERLAY_ID}.is-active {
      display: block;
    }
    #${OVERLAY_ID} .tvr-vignette {
      position: absolute;
      inset: 0;
      background:
        linear-gradient(180deg, rgba(6, 10, 16, 0.58) 0%, rgba(6, 10, 16, 0) 18%, rgba(6, 10, 16, 0) 76%, rgba(6, 10, 16, 0.72) 100%),
        radial-gradient(ellipse at center, transparent 58%, rgba(4, 8, 14, 0.36) 100%);
      pointer-events: none;
    }
    #${OVERLAY_ID} .tvr-letterbox-top,
    #${OVERLAY_ID} .tvr-letterbox-bottom {
      position: absolute;
      left: 0;
      right: 0;
      height: 18px;
      background: rgba(5, 8, 12, 0.92);
      pointer-events: none;
    }
    #${OVERLAY_ID} .tvr-letterbox-top { top: 0; }
    #${OVERLAY_ID} .tvr-letterbox-bottom { bottom: 0; }

    #${OVERLAY_ID} .tvr-topbar {
      position: absolute;
      top: calc(32px + env(safe-area-inset-top, 0px));
      left: calc(28px + env(safe-area-inset-left, 0px));
      right: calc(28px + env(safe-area-inset-right, 0px));
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
    }
    #${OVERLAY_ID} .tvr-top-left,
    #${OVERLAY_ID} .tvr-top-right {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    #${OVERLAY_ID} .tvr-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 7px 13px;
      border-radius: 999px;
      background: rgba(10, 15, 24, 0.78);
      border: 1px solid rgba(255, 255, 255, 0.14);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.11em;
      text-transform: uppercase;
      line-height: 1;
      white-space: nowrap;
    }
    #${OVERLAY_ID} .tvr-rec-pill {
      border-color: rgba(255, 59, 48, 0.55);
      background: rgba(34, 10, 12, 0.84);
      color: #fff5f5;
    }
    #${OVERLAY_ID} .tvr-rec-dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: #ff3b30;
      box-shadow: 0 0 10px rgba(255, 59, 48, 0.95);
      animation: tvr-rec-pulse 1.15s ease-in-out infinite;
    }
    @keyframes tvr-rec-pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.28; transform: scale(0.8); }
    }
    #${OVERLAY_ID} .tvr-cam-badge {
      color: #e2ecf8;
      border-left: 3px solid #38bdf8;
      border-radius: 4px 12px 12px 4px;
    }
    #${OVERLAY_ID} .tvr-track-badge {
      color: rgba(226, 236, 248, 0.78);
      font-weight: 700;
    }
    #${OVERLAY_ID} .tvr-slomo-badge {
      opacity: 0;
      transform: translateY(-4px) scale(0.95);
      transition: opacity 0.22s ease, transform 0.22s ease;
      background: rgba(46, 28, 4, 0.9);
      border-color: rgba(245, 158, 11, 0.8);
      color: #fbbf24;
      box-shadow: 0 0 18px rgba(245, 158, 11, 0.35);
    }
    #${OVERLAY_ID} .tvr-slomo-badge.is-visible {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
    #${OVERLAY_ID} .tvr-telemetry {
      display: inline-flex;
      align-items: baseline;
      gap: 10px;
      padding: 7px 14px;
      border-radius: 10px;
      background: rgba(10, 15, 24, 0.78);
      border: 1px solid rgba(255, 255, 255, 0.14);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      font-variant-numeric: tabular-nums;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
      white-space: nowrap;
      flex-shrink: 0;
    }
    #${OVERLAY_ID} .tvr-speed-val {
      font-size: 20px;
      font-weight: 900;
      color: #ffffff;
      letter-spacing: -0.02em;
    }
    #${OVERLAY_ID} .tvr-speed-unit {
      font-size: 10px;
      font-weight: 700;
      color: rgba(203, 213, 225, 0.76);
      letter-spacing: 0.08em;
      text-transform: uppercase;
      margin-left: -6px;
    }
    #${OVERLAY_ID} .tvr-divider {
      width: 1px;
      height: 16px;
      background: rgba(255, 255, 255, 0.18);
      align-self: center;
    }
    #${OVERLAY_ID} .tvr-time-val {
      font-size: 13px;
      font-weight: 800;
      color: #e2e8f0;
      letter-spacing: 0.04em;
    }
    #${OVERLAY_ID} .tvr-time-total {
      color: rgba(148, 163, 184, 0.85);
      font-weight: 600;
    }

    #${OVERLAY_ID} .tvr-bottom {
      position: absolute;
      left: calc(28px + env(safe-area-inset-left, 0px));
      right: calc(28px + env(safe-area-inset-right, 0px));
      bottom: calc(30px + env(safe-area-inset-bottom, 0px));
      display: flex;
      flex-direction: column;
      gap: 10px;
      pointer-events: auto;
    }
    #${OVERLAY_ID} .tvr-scrubber-row {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 8px 14px;
      border-radius: 12px;
      background: rgba(10, 15, 24, 0.78);
      border: 1px solid rgba(255, 255, 255, 0.12);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
    }
    #${OVERLAY_ID} .tvr-scrubber {
      position: relative;
      flex: 1;
      height: 24px;
      display: flex;
      align-items: center;
      cursor: pointer;
      touch-action: none;
    }
    #${OVERLAY_ID} .tvr-scrubber-track {
      position: relative;
      width: 100%;
      height: 5px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.18);
      overflow: hidden;
    }
    #${OVERLAY_ID} .tvr-scrubber-fill {
      height: 100%;
      width: 0%;
      border-radius: 999px;
      background: linear-gradient(90deg, #ff3b30 0%, #f59e0b 100%);
    }
    #${OVERLAY_ID} .tvr-scrubber-thumb {
      position: absolute;
      top: 50%;
      left: 0%;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #ffffff;
      border: 2px solid #ff3b30;
      transform: translate(-50%, -50%);
      box-shadow: 0 0 10px rgba(255, 59, 48, 0.65);
      pointer-events: none;
    }
    #${OVERLAY_ID} .tvr-zone-marker {
      position: absolute;
      top: -1px;
      width: 3px;
      height: 7px;
      border-radius: 2px;
      background: rgba(245, 158, 11, 0.9);
      transform: translateX(-50%);
      pointer-events: none;
    }
    #${OVERLAY_ID} .tvr-actions {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    #${OVERLAY_ID} .tvr-btn-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    #${OVERLAY_ID} .tvr-btn {
      appearance: none;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: rgba(12, 18, 29, 0.84);
      color: #f1f5f9;
      border-radius: 8px;
      padding: 8px 13px;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      cursor: pointer;
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      transition: background 0.16s ease, border-color 0.16s ease, transform 0.1s ease;
      white-space: nowrap;
    }
    #${OVERLAY_ID} .tvr-btn:hover {
      background: rgba(30, 41, 59, 0.95);
      border-color: rgba(255, 255, 255, 0.36);
    }
    #${OVERLAY_ID} .tvr-btn:active {
      transform: translateY(1px);
    }
    #${OVERLAY_ID} .tvr-btn-exit {
      border-color: rgba(255, 59, 48, 0.52);
      background: rgba(58, 14, 18, 0.86);
      color: #ffe4e6;
    }
    #${OVERLAY_ID} .tvr-btn-exit:hover {
      background: rgba(94, 18, 26, 0.95);
      border-color: rgba(255, 59, 48, 0.85);
    }
    #${OVERLAY_ID} .tvr-status-chip {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: rgba(203, 213, 225, 0.72);
      padding: 6px 10px;
      border-radius: 6px;
      background: rgba(10, 15, 24, 0.55);
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
    #${OVERLAY_ID} .tvr-status-chip.is-paused {
      color: #fbbf24;
      border-color: rgba(245, 158, 11, 0.45);
      background: rgba(46, 28, 4, 0.72);
    }
    @media (max-width: 720px) {
      #${OVERLAY_ID} .tvr-topbar {
        top: calc(22px + env(safe-area-inset-top, 0px));
        left: calc(12px + env(safe-area-inset-left, 0px));
        right: calc(12px + env(safe-area-inset-right, 0px));
        gap: 8px;
      }
      #${OVERLAY_ID} .tvr-bottom {
        left: calc(12px + env(safe-area-inset-left, 0px));
        right: calc(12px + env(safe-area-inset-right, 0px));
        bottom: calc(22px + env(safe-area-inset-bottom, 0px));
        gap: 8px;
      }
      #${OVERLAY_ID} .tvr-track-badge {
        display: none;
      }
      #${OVERLAY_ID} .tvr-btn {
        padding: 8px 10px;
        font-size: 10px;
        min-height: 36px;
      }
    }
    @media (max-width: 480px) {
      #${OVERLAY_ID} .tvr-letterbox-top,
      #${OVERLAY_ID} .tvr-letterbox-bottom {
        height: 10px;
      }
      #${OVERLAY_ID} .tvr-topbar {
        top: calc(14px + env(safe-area-inset-top, 0px));
        flex-wrap: wrap;
        align-items: center;
      }
      #${OVERLAY_ID} .tvr-telemetry {
        white-space: nowrap;
        flex-shrink: 0;
      }
      #${OVERLAY_ID} .tvr-speed-unit,
      #${OVERLAY_ID} .tvr-time-val {
        white-space: nowrap;
      }
      #${OVERLAY_ID} .tvr-top-left {
        gap: 6px;
      }
      #${OVERLAY_ID} .tvr-pill {
        padding: 5px 9px;
        font-size: 9px;
        gap: 5px;
      }
      #${OVERLAY_ID} .tvr-telemetry {
        padding: 5px 9px;
        gap: 6px;
      }
      #${OVERLAY_ID} .tvr-speed-val {
        font-size: 15px;
      }
      #${OVERLAY_ID} .tvr-time-val {
        font-size: 11px;
      }
      #${OVERLAY_ID} .tvr-status-chip {
        display: none;
      }
      #${OVERLAY_ID} .tvr-actions {
        gap: 6px;
        justify-content: center;
      }
      #${OVERLAY_ID} .tvr-btn-group {
        gap: 6px;
        justify-content: center;
      }
      #${OVERLAY_ID} .tvr-btn {
        padding: 8px 8px;
        font-size: 9px;
        letter-spacing: 0.04em;
        min-height: 38px;
      }
    }
  `;
  document.head.appendChild(style);
}

export class TVReplayController {
  /**
   * @param {object} THREE Three.js namespace
   * @param {object} camera Three.js PerspectiveCamera
   * @param {object} [options]
   * @param {Function} [options.onExit] Called when the user exits TV Replay (ESC or exit button)
   * @param {string} [options.trackName] Default track display name
   */
  constructor(THREE, camera, options = {}) {
    this.THREE = THREE;
    this.camera = camera;
    this.onExit = typeof options.onExit === 'function' ? options.onExit : null;
    this.defaultTrackName = options.trackName || 'APEX DH-29';

    this.active = false;
    if (typeof document !== 'undefined' && document.body) document.body.classList.remove('apex-tv-replay-active');
    this.paused = false;
    this.track = null;
    this.trackName = this.defaultTrackName;
    this.bikeGroup = null;

    this._samples = [];
    this._duration = 0;
    this._t = 0;
    this._cursor = 0;
    this._finishHoldTimer = 0;
    this._realClock = 0;

    this._speedIdx = 0; // 1x default
    this._userSpeed = SPEED_OPTIONS[0];
    this._autoSlowMoFactor = 1.0;

    this._cameraModeIdx = 0; // 'auto'
    this._cameraMode = CAMERA_MODES[0];
    this._activeCamShot = 'trackside'; // 'trackside' | 'drone' | 'low' | 'drop'
    this._activeCamCode = 'CAM 01';
    this._activeCamLabel = 'ТРЕКОВАЯ КАМЕРА';
    this._camSwitchTimer = 0;
    this._nextSwitchInterval = 4.8;
    this._autoCycleIdx = 0;
    this._activeAnchor = null;
    this._anchors = [];
    this._slowMoZones = [];

    this._savedFov = null;
    this._savedPos = THREE ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
    this._savedQuat = THREE ? new THREE.Quaternion() : null;
    this._currentCamPos = THREE ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
    this._desiredCamPos = THREE ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
    this._lookTarget = THREE ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
    this._desiredLook = THREE ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
    this._camInitialized = false;
    this._currentFov = 50;
    this._lastState = {
      x: 0, y: 0, z: 0,
      yaw: 0, pitch: 0, roll: 0,
      steer: 0, whip: 0, fork: 0.12, rear: 0.12,
      speed: 0, speedMs: 0, airborne: 0,
      t: 0, duration: 0,
    };

    this._hud = null;
    this._scrubbing = false;
    this._lastHudTimeStr = '';
    this._lastHudSpeedStr = '';
    this._lastHudCamStr = '';
    this._lastHudSlowMo = false;

    this._onKeyDownBound = this._handleKeyDown.bind(this);
    this._onScrubMoveBound = this._handleScrubMove.bind(this);
    this._onScrubUpBound = this._handleScrubUp.bind(this);
  }

  /**
   * Starts TV Replay playback.
   * @param {Array} samples Recorded run samples (array-of-arrays or array-of-objects)
   * @param {object} track Track instance from DownhillTerrainTrack
   * @param {object} [meta]
   * @param {string} [meta.trackName]
   * @param {number} [meta.finishTimeSec]
   * @param {object} [meta.bikeGroup]
   */
  start(samples, track, meta = {}) {
    this.track = track || null;
    this.trackName = meta.trackName || track?.manifest?.trackName || track?.trackName || this.defaultTrackName;
    this.bikeGroup = meta.bikeGroup || null;

    if (this.camera && !this.active) {
      this._savedFov = this.camera.fov;
      if (this._savedPos && typeof this._savedPos.copy === 'function') {
        this._savedPos.copy(this.camera.position);
      }
      if (this._savedQuat && typeof this._savedQuat.copy === 'function') {
        this._savedQuat.copy(this.camera.quaternion);
      }
      this._currentFov = this.camera.fov || 50;
    }

    this._samples = this._normalizeSamples(samples, track, meta.finishTimeSec);
    this._duration = this._samples.length > 0 ? this._samples[this._samples.length - 1].t : 10;
    if (meta.finishTimeSec && Number.isFinite(meta.finishTimeSec) && meta.finishTimeSec > this._duration && this._samples.length >= 2) {
      this._duration = meta.finishTimeSec;
    }

    this._buildBroadcastZones(track);
    this._ensureHud();
    this._renderZoneMarkers();

    this._t = 0;
    this._cursor = 0;
    this._finishHoldTimer = 0;
    this.paused = false;
    this.active = true;
    if (typeof document !== 'undefined' && document.body) document.body.classList.add('apex-tv-replay-active');
    this._autoSlowMoFactor = 1.0;
    this._camSwitchTimer = 0;
    this._nextSwitchInterval = 4.6;
    this._autoCycleIdx = 0;
    this._activeAnchor = null;
    this._camInitialized = false;

    this._selectShotForState(this._sampleAt(0), true);
    this._updateHudStatic();
    this._updateHudDynamic(this._lastState, true);

    if (this._hud?.root) {
      this._hud.root.classList.add('is-active');
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this._onKeyDownBound, { capture: true, passive: false });
    }
  }

  /**
   * Advances playback, updates slow-motion, camera director, bike callback, and HUD.
   * @param {number} dt Delta time in seconds
   * @param {Function} [bikeApplyFn] Callback receiving interpolated rider state
   */
  update(dt, bikeApplyFn) {
    if (!this.active) return;

    const rawDt = clamp(Number.isFinite(dt) ? dt : 0.016, 0, 0.1);
    this._realClock += rawDt;

    // Evaluate state at current t first to determine slow-mo factor
    let state = this._sampleAt(this._t);

    // Automatic slow-motion on big drops / jumps / airborne moments
    const inSlowMoTrigger = this._shouldTriggerSlowMo(state);
    const targetSlowMo = inSlowMoTrigger ? SLOW_MO_TARGET : 1.0;
    const slowMoRate = inSlowMoTrigger ? 8.5 : 3.4;
    this._autoSlowMoFactor = lerp(
      this._autoSlowMoFactor,
      targetSlowMo,
      1 - Math.exp(-slowMoRate * rawDt)
    );

    if (!this.paused && !this._scrubbing) {
      if (this._t >= this._duration) {
        this._finishHoldTimer += rawDt;
        if (this._finishHoldTimer >= FINISH_HOLD_SEC) {
          this._t = 0;
          this._cursor = 0;
          this._finishHoldTimer = 0;
          this._camSwitchTimer = 0;
          this._autoSlowMoFactor = 1.0;
          this._camInitialized = false;
          this._activeAnchor = null;
        }
      } else {
        const advance = rawDt * this._userSpeed * this._autoSlowMoFactor;
        this._t = Math.min(this._duration, this._t + advance);
        if (this._t >= this._duration) {
          this._finishHoldTimer = 0;
        }
      }
      state = this._sampleAt(this._t);
    }

    // Apply pose to bike/rider mesh via callback (or directly to bikeGroup fallback)
    if (typeof bikeApplyFn === 'function') {
      bikeApplyFn(state);
    } else if (this.bikeGroup) {
      this.bikeGroup.position.set(state.x, state.y, state.z);
      this.bikeGroup.rotation.order = 'YXZ';
      this.bikeGroup.rotation.set(-state.pitch, state.yaw, -state.roll);
    }

    // Update broadcast camera director
    this._updateCamera(rawDt, state, inSlowMoTrigger);

    // Update HUD overlay
    this._updateHudDynamic(state, false);
  }

  /**
   * Stops TV Replay mode, restores original camera FOV, removes keyboard listeners, and hides HUD.
   */
  stop() {
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.remove('apex-tv-replay-active');
    }
    if (!this.active) return;
    this.active = false;
    this.paused = false;
    this._scrubbing = false;

    if (this.camera) {
      if (this._savedPos && typeof this.camera.position?.copy === 'function') {
        this.camera.position.copy(this._savedPos);
      }
      if (this._savedQuat && typeof this.camera.quaternion?.copy === 'function') {
        this.camera.quaternion.copy(this._savedQuat);
      }
      if (this._savedFov !== null) {
        this.camera.fov = this._savedFov;
        if (typeof this.camera.updateProjectionMatrix === 'function') {
          this.camera.updateProjectionMatrix();
        }
      }
    }

    if (this._hud?.root) {
      this._hud.root.classList.remove('is-active');
    }

    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this._onKeyDownBound, { capture: true });
      window.removeEventListener('pointermove', this._onScrubMoveBound);
      window.removeEventListener('pointerup', this._onScrubUpBound);
      window.removeEventListener('pointercancel', this._onScrubUpBound);
    }
  }

  isActive() {
    return this.active;
  }

  togglePause() {
    if (!this.active) return false;
    this.paused = !this.paused;
    this._updateHudStatic();
    return this.paused;
  }

  cycleCamera() {
    this._cameraModeIdx = (this._cameraModeIdx + 1) % CAMERA_MODES.length;
    this._cameraMode = CAMERA_MODES[this._cameraModeIdx];
    this._camSwitchTimer = 0;
    this._activeAnchor = null;
    this._camInitialized = false;

    if (this.active) {
      this._selectShotForState(this._lastState, true);
      this._updateHudStatic();
      this._updateHudDynamic(this._lastState, true);
    }
    return this._cameraMode;
  }

  cycleSpeed() {
    this._speedIdx = (this._speedIdx + 1) % SPEED_OPTIONS.length;
    this._userSpeed = SPEED_OPTIONS[this._speedIdx];
    this._updateHudStatic();
    return this._userSpeed;
  }

  /**
   * Fully tears down listeners and injected overlay DOM element.
   */
  dispose() {
    this.stop();
    if (this._hud?.root && this._hud.root.parentNode) {
      this._hud.root.parentNode.removeChild(this._hud.root);
    }
    this._hud = null;
    this._samples = [];
    this._anchors = [];
    this._slowMoZones = [];
    this.track = null;
    this.bikeGroup = null;
  }

  // ---------------------------------------------------------------------------
  // Sample normalization & safe demo fallback
  // ---------------------------------------------------------------------------

  _normalizeSamples(rawSamples, track, finishTimeSec) {
    const out = [];
    if (Array.isArray(rawSamples) && rawSamples.length >= 2) {
      for (let i = 0; i < rawSamples.length; i++) {
        const s = rawSamples[i];
        if (!s) continue;

        let obj;
        if (Array.isArray(s) || ArrayBuffer.isView(s)) {
          if (s.length < 4) continue;
          const x = safeFinite(s[1], 0);
          const y = safeFinite(s[2], 0);
          const z = safeFinite(s[3], 0);
          const groundY = this._getGroundHeight(track, x, z, y);
          const airborne = s.length >= 12
            ? clamp(safeFinite(s[11], 0), 0, 1)
            : clamp((y - groundY) / 0.85, 0, 1);
          obj = {
            t: safeFinite(s[0], i * 0.05),
            x,
            y,
            z,
            yaw: safeFinite(s[4], 0),
            pitch: safeFinite(s[5], 0),
            roll: safeFinite(s[6], 0),
            steer: s.length >= 8 ? safeFinite(s[7], 0) : 0,
            fork: s.length >= 9 ? safeFinite(s[8], 0.12) : 0.12,
            rear: s.length >= 10 ? safeFinite(s[9], 0.12) : 0.12,
            speed: s.length >= 11 ? safeFinite(s[10], 0) : 0,
            airborne,
          };
        } else if (typeof s === 'object') {
          const x = safeFinite(s.x, 0);
          const y = safeFinite(s.y, 0);
          const z = safeFinite(s.z, 0);
          const groundY = this._getGroundHeight(track, x, z, y);
          const airborne = s.airborne !== undefined
            ? (typeof s.airborne === 'boolean' ? (s.airborne ? 1 : 0) : clamp(safeFinite(s.airborne, 0), 0, 1))
            : clamp((y - groundY) / 0.85, 0, 1);
          obj = {
            t: safeFinite(s.t ?? s.time ?? s.elapsedSec, i * 0.05),
            x,
            y,
            z,
            yaw: safeFinite(s.yaw, 0),
            pitch: safeFinite(s.pitch, 0),
            roll: safeFinite(s.roll, 0),
            steer: safeFinite(s.steer ?? s.whip, 0),
            fork: safeFinite(s.fork ?? s.forkComp, 0.12),
            rear: safeFinite(s.rear ?? s.rearComp, 0.12),
            speed: safeFinite(s.speed ?? s.speedMs, 0),
            airborne,
          };
        } else {
          continue;
        }
        out.push(obj);
      }

      // Ensure monotonically non-decreasing timestamps
      if (out.length >= 2) {
        out.sort((a, b) => a.t - b.t);
        const t0 = out[0].t;
        if (t0 > 0) {
          for (let i = 0; i < out.length; i++) out[i].t -= t0;
        }
        // Derive speed if missing across all samples
        let maxSpeed = 0;
        for (let i = 0; i < out.length; i++) {
          if (out[i].speed > maxSpeed) maxSpeed = out[i].speed;
        }
        if (maxSpeed <= 0.05) {
          for (let i = 1; i < out.length; i++) {
            const dt = out[i].t - out[i - 1].t;
            if (dt > 1e-4) {
              out[i].speed = clamp(
                Math.hypot(out[i].x - out[i - 1].x, out[i].y - out[i - 1].y, out[i].z - out[i - 1].z) / dt,
                0,
                38
              );
            }
          }
          if (out.length > 1) out[0].speed = out[1].speed;
        }
        return out;
      }
    }

    // Safe fallback demo spline along the track so TV Replay never crashes
    return this._synthesizeDemoSpline(track, finishTimeSec);
  }

  _synthesizeDemoSpline(track, finishTimeSec) {
    const startZ = safeFinite(track?.manifest?.startZ ?? track?.startZ, 0);
    const finishZ = safeFinite(track?.manifest?.finishZ ?? track?.finishZ, startZ + 320);
    const spanZ = Math.max(80, Math.min(480, finishZ - startZ));
    const zEnd = startZ + spanZ;
    const totalSec = clamp(safeFinite(finishTimeSec, 18), 10, 40);
    const count = 120;
    const out = [];

    for (let i = 0; i <= count; i++) {
      const u = i / count;
      const t = u * totalSec;
      const z = lerp(startZ, zEnd, u);
      const x = this._getCenterlineX(track, z) + Math.sin(u * Math.PI * 6) * 0.9;
      const groundY = this._getGroundHeight(track, x, z, -u * 42);

      // Add a small stylized jump arc in the middle so demo shows slow-mo nicely
      const jumpDelta = Math.abs(u - 0.52);
      const jumpLift = jumpDelta < 0.045 ? Math.cos((jumpDelta / 0.045) * (Math.PI * 0.5)) * 1.35 : 0;
      const y = groundY + jumpLift;

      const zNext = Math.min(zEnd, z + 2.0);
      const xNext = this._getCenterlineX(track, zNext) + Math.sin(Math.min(1, u + 2 / spanZ) * Math.PI * 6) * 0.9;
      const yNext = this._getGroundHeight(track, xNext, zNext, -(u + 2 / spanZ) * 42);
      const yaw = Math.atan2(xNext - x, zNext - z);
      const pitch = Math.atan2(groundY - yNext, Math.max(0.1, Math.hypot(xNext - x, zNext - z)));
      const roll = Math.sin(u * Math.PI * 6) * 0.14;
      const speed = 13.5 + Math.sin(u * Math.PI) * 5.0;

      out.push({
        t,
        x,
        y,
        z,
        yaw,
        pitch,
        roll,
        steer: roll * 0.5,
        fork: jumpLift > 0.1 ? 0.04 : 0.16,
        rear: jumpLift > 0.1 ? 0.04 : 0.18,
        speed,
        airborne: clamp(jumpLift / 0.85, 0, 1),
      });
    }
    return out;
  }

  _getGroundHeight(track, x, z, fallbackY = 0) {
    if (track) {
      if (typeof track.getTerrainHeight === 'function') {
        const h = track.getTerrainHeight(x, z);
        if (Number.isFinite(h)) return h;
      }
      if (typeof track.getSurfaceAt === 'function') {
        const s = track.getSurfaceAt(x, z);
        if (s && Number.isFinite(s.y)) return s.y;
      }
      if (typeof track.getGroundHeight === 'function') {
        const h = track.getGroundHeight(x, z);
        if (Number.isFinite(h)) return h;
      }
      if (typeof track.getHeight === 'function') {
        const h = track.getHeight(x, z);
        if (Number.isFinite(h)) return h;
      }
      if (typeof track.getSurfaceHeight === 'function') {
        const h = track.getSurfaceHeight(x, z);
        if (Number.isFinite(h)) return h;
      }
    }
    return fallbackY;
  }

  _getCenterlineX(track, z) {
    if (track) {
      if (typeof track.getTrackCenterAtZ === 'function') {
        const p = track.getTrackCenterAtZ(z);
        if (p && Number.isFinite(p.cx)) return p.cx;
        if (p && Number.isFinite(p.x)) return p.x;
      }
      if (typeof track.getCenterAtZ === 'function') {
        const p = track.getCenterAtZ(z);
        if (p && Number.isFinite(p.cx)) return p.cx;
        if (p && Number.isFinite(p.x)) return p.x;
      }
      if (typeof track.getCenterlineX === 'function') {
        const cx = track.getCenterlineX(z);
        if (Number.isFinite(cx)) return cx;
      }
      if (typeof track.sampleCenterline === 'function') {
        const p = track.sampleCenterline(z);
        if (p && Number.isFinite(p.cx)) return p.cx;
        if (p && Number.isFinite(p.x)) return p.x;
      }
    }
    return 0;
  }

  // ---------------------------------------------------------------------------
  // Broadcast anchor zones & slow-mo zone extraction
  // ---------------------------------------------------------------------------

  _buildBroadcastZones(track) {
    this._anchors = [];
    this._slowMoZones = [];

    const manifest = (track && track.manifest && typeof track.manifest === 'object') ? track.manifest : {};
    const jumpZones = Array.isArray(manifest.jumpZones)
      ? manifest.jumpZones
      : (Array.isArray(track?.jumpZones) ? track.jumpZones : []);
    const dropZone = manifest.dropZone || track?.dropZone || null;
    const bridgeZone = manifest.bridgeZone || track?.bridgeZone || null;
    const rockGardenZones = Array.isArray(manifest.rockGardenZones)
      ? manifest.rockGardenZones
      : (Array.isArray(track?.rockGardenZones) ? track.rockGardenZones : []);

    const makeAnchor = (id, kind, zFocus, sideSign, lateralDist, heightOffset, camCode, camLabel, zMin, zMax) => {
      const cx = this._getCenterlineX(track, zFocus);
      const camX = cx + sideSign * lateralDist;
      const camZ = zFocus + (kind === 'drop' ? 7.5 : kind === 'bridge' ? 5.5 : 8.5);
      const groundY = this._getGroundHeight(track, camX, camZ, this._getGroundHeight(track, cx, zFocus, 0));
      return {
        id,
        kind,
        zMin,
        zMax,
        zFocus,
        camX,
        camY: groundY + heightOffset,
        camZ,
        camCode,
        camLabel,
      };
    };

    if (dropZone && Number.isFinite(dropZone.zCenter ?? dropZone.zMin)) {
      const zCenter = Number.isFinite(dropZone.zCenter) ? dropZone.zCenter : 0.5 * ((dropZone.zMin || 0) + (dropZone.zMax || 0));
      const zMin = (Number.isFinite(dropZone.zMin) ? dropZone.zMin : zCenter - 6) - SLOW_MO_ZONE_PAD_M;
      const zMax = (Number.isFinite(dropZone.zMax) ? dropZone.zMax : zCenter + 8) + SLOW_MO_ZONE_PAD_M;
      this._slowMoZones.push({ zMin, zMax, kind: 'drop' });
      this._anchors.push(makeAnchor(
        'drop-zone',
        'drop',
        zCenter,
        1,
        10.5,
        3.2,
        'CAM 04',
        'ДРОП-КАМЕРА',
        zMin - 10,
        zMax + 14
      ));
    }

    for (let i = 0; i < jumpZones.length; i++) {
      const jz = jumpZones[i];
      if (!jz) continue;
      const lipZ = Number.isFinite(jz.lipZ) ? jz.lipZ : (Number.isFinite(jz.zCenter) ? jz.zCenter : NaN);
      if (!Number.isFinite(lipZ)) continue;
      const landingZ = Number.isFinite(jz.landingEndZ) ? jz.landingEndZ : lipZ + 14;
      const zMin = lipZ - SLOW_MO_ZONE_PAD_M;
      const zMax = landingZ + SLOW_MO_ZONE_PAD_M;
      this._slowMoZones.push({ zMin, zMax, kind: jz.kind || 'jump' });

      const sideSign = i % 2 === 0 ? -1 : 1;
      const isDrop = jz.kind === 'drop';
      this._anchors.push(makeAnchor(
        jz.id || `jump-${i}`,
        isDrop ? 'drop' : 'jump',
        0.5 * (lipZ + landingZ),
        sideSign,
        isDrop ? 10.5 : 12.0,
        isDrop ? 3.0 : 3.8,
        isDrop ? 'CAM 04' : 'CAM 01',
        isDrop ? 'ДРОП-КАМЕРА' : 'ТРЕКОВАЯ КАМЕРА',
        lipZ - 14,
        landingZ + 16
      ));
    }

    if (bridgeZone && Number.isFinite(bridgeZone.zCenter ?? bridgeZone.zMin)) {
      const zCenter = Number.isFinite(bridgeZone.zCenter) ? bridgeZone.zCenter : 0.5 * ((bridgeZone.zMin || 0) + (bridgeZone.zMax || 0));
      const zMin = (Number.isFinite(bridgeZone.zMin) ? bridgeZone.zMin : zCenter - 12) - 10;
      const zMax = (Number.isFinite(bridgeZone.zMax) ? bridgeZone.zMax : zCenter + 12) + 12;
      this._anchors.push(makeAnchor(
        'bridge-zone',
        'bridge',
        zCenter,
        -1,
        13.5,
        4.6,
        'CAM 01',
        'ТРЕКОВАЯ КАМЕРА',
        zMin,
        zMax
      ));
    }

    for (let i = 0; i < rockGardenZones.length; i++) {
      const rg = rockGardenZones[i];
      if (!rg) continue;
      const zCenter = Number.isFinite(rg.zCenter)
        ? rg.zCenter
        : (Number.isFinite(rg.zMin) && Number.isFinite(rg.zMax) ? 0.5 * (rg.zMin + rg.zMax) : NaN);
      if (!Number.isFinite(zCenter)) continue;
      const zMin = (Number.isFinite(rg.zMin) ? rg.zMin : zCenter - 12) - 8;
      const zMax = (Number.isFinite(rg.zMax) ? rg.zMax : zCenter + 12) + 10;
      this._anchors.push(makeAnchor(
        `rock-garden-${i}`,
        'rock',
        zCenter,
        i % 2 === 0 ? 1 : -1,
        11.0,
        2.6,
        'CAM 03',
        'НИЗКИЙ ТЕЛЕВИК',
        zMin,
        zMax
      ));
    }

    this._anchors.sort((a, b) => a.zFocus - b.zFocus);
  }

  _shouldTriggerSlowMo(state) {
    if (!state) return false;
    if (state.airborne > 0.45) return true;
    const z = state.z;
    for (let i = 0; i < this._slowMoZones.length; i++) {
      const zone = this._slowMoZones[i];
      if (z >= zone.zMin && z <= zone.zMax) return true;
    }
    return false;
  }

  _findMatchingAnchor(z) {
    for (let i = 0; i < this._anchors.length; i++) {
      const a = this._anchors[i];
      if (z >= a.zMin && z <= a.zMax) return a;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Hermite sample interpolation
  // ---------------------------------------------------------------------------

  _sampleAt(t) {
    const samples = this._samples;
    const out = this._lastState;
    if (!samples || samples.length === 0) return out;

    const lastIdx = samples.length - 1;
    const clampedT = clamp(t, 0, this._duration);

    if (clampedT <= samples[0].t || lastIdx === 0) {
      const s = samples[0];
      this._copySampleToState(s, out, clampedT);
      return out;
    }
    if (clampedT >= samples[lastIdx].t) {
      const s = samples[lastIdx];
      this._copySampleToState(s, out, clampedT);
      return out;
    }

    let i = Math.min(this._cursor, lastIdx - 1);
    if (i < 0) i = 0;
    while (i < lastIdx - 1 && samples[i + 1].t < clampedT) i++;
    while (i > 0 && samples[i].t > clampedT) i--;
    this._cursor = i;

    const s0 = samples[i];
    const s1 = samples[i + 1];
    const hasPrev = i > 0;
    const hasNext = i + 2 <= lastIdx;
    const sM1 = hasPrev ? samples[i - 1] : s0;
    const sP1 = hasNext ? samples[i + 2] : s1;
    const span = s1.t - s0.t;
    const u = span > 1e-6 ? clamp((clampedT - s0.t) / span, 0, 1) : 0;

    out.x = hermiteCatmullRom(sM1, s0, s1, sP1, 'x', u, hasPrev, hasNext);
    out.y = hermiteCatmullRom(sM1, s0, s1, sP1, 'y', u, hasPrev, hasNext);
    out.z = hermiteCatmullRom(sM1, s0, s1, sP1, 'z', u, hasPrev, hasNext);
    out.yaw = lerpAngle(s0.yaw, s1.yaw, u);
    out.pitch = lerpAngle(s0.pitch, s1.pitch, u);
    out.roll = lerpAngle(s0.roll, s1.roll, u);
    out.steer = lerp(s0.steer, s1.steer, u);
    out.whip = out.steer;
    out.fork = lerp(s0.fork, s1.fork, u);
    out.rear = lerp(s0.rear, s1.rear, u);
    out.speed = lerp(s0.speed, s1.speed, u);
    out.speedMs = out.speed;
    out.airborne = lerp(s0.airborne, s1.airborne, u);
    out.t = clampedT;
    out.duration = this._duration;
    return out;
  }

  _copySampleToState(s, out, clampedT) {
    out.x = s.x;
    out.y = s.y;
    out.z = s.z;
    out.yaw = s.yaw;
    out.pitch = s.pitch;
    out.roll = s.roll;
    out.steer = s.steer;
    out.whip = s.steer;
    out.fork = s.fork;
    out.rear = s.rear;
    out.speed = s.speed;
    out.speedMs = s.speed;
    out.airborne = s.airborne;
    out.t = clampedT;
    out.duration = this._duration;
  }

  // ---------------------------------------------------------------------------
  // Broadcast Multi-Cam Director
  // ---------------------------------------------------------------------------

  _selectShotForState(state, forceNewAnchor) {
    if (this._cameraMode === 'trackside') {
      this._activeCamShot = 'trackside';
      this._activeCamCode = 'CAM 01';
      this._activeCamLabel = 'ТРЕКОВАЯ КАМЕРА';
      if (forceNewAnchor) this._placeDynamicTracksideAnchor(state);
      return;
    }
    if (this._cameraMode === 'drone') {
      this._activeCamShot = 'drone';
      this._activeCamCode = 'CAM 02';
      this._activeCamLabel = 'ДРОН-СОПРОВОЖДЕНИЕ';
      this._activeAnchor = null;
      return;
    }
    if (this._cameraMode === 'low') {
      this._activeCamShot = 'low';
      this._activeCamCode = 'CAM 03';
      this._activeCamLabel = 'НИЗКИЙ ТЕЛЕВИК';
      this._activeAnchor = null;
      return;
    }

    // AUTO director mode: prioritize manifest anchor zones (drop/jump/bridge/rock garden)
    const zoneAnchor = this._findMatchingAnchor(state.z);
    if (zoneAnchor) {
      if (this._activeAnchor !== zoneAnchor) {
        this._activeAnchor = zoneAnchor;
        this._activeCamShot = zoneAnchor.kind === 'drop' ? 'drop' : 'trackside';
        this._activeCamCode = zoneAnchor.camCode;
        this._activeCamLabel = zoneAnchor.camLabel;
        this._camSwitchTimer = 0;
        this._nextSwitchInterval = 4.6 + ((zoneAnchor.zFocus * 13) % 14) * 0.1;
        this._camInitialized = false;
      }
      return;
    }

    // Otherwise cycle smoothly every 4–6 seconds between Trackside, Drone, and Low cam
    const autoCycle = ['trackside', 'drone', 'low'];
    const shot = autoCycle[this._autoCycleIdx % autoCycle.length];
    this._activeCamShot = shot;
    if (shot === 'trackside') {
      this._activeCamCode = 'CAM 01';
      this._activeCamLabel = 'ТРЕКОВАЯ КАМЕРА';
      if (forceNewAnchor) this._placeDynamicTracksideAnchor(state);
    } else if (shot === 'drone') {
      this._activeCamCode = 'CAM 02';
      this._activeCamLabel = 'ДРОН-СОПРОВОЖДЕНИЕ';
      this._activeAnchor = null;
    } else {
      this._activeCamCode = 'CAM 03';
      this._activeCamLabel = 'НИЗКИЙ ТЕЛЕВИК';
      this._activeAnchor = null;
    }
  }

  _placeDynamicTracksideAnchor(state) {
    const fwdX = Math.sin(state.yaw);
    const fwdZ = Math.cos(state.yaw);
    const rightX = Math.cos(state.yaw);
    const rightZ = -Math.sin(state.yaw);

    // Position outside apex / ahead of the rider along the descent
    const sideSign = (this._autoCycleIdx % 2 === 0 ? 1 : -1) * (state.roll >= 0 ? -1 : 1);
    const lookAhead = 15 + clamp(state.speed * 0.55, 0, 14);
    const lateral = 7.5 + (this._autoCycleIdx % 3) * 1.4;
    const camX = state.x + fwdX * lookAhead + rightX * sideSign * lateral;
    const camZ = state.z + fwdZ * lookAhead + rightZ * sideSign * lateral;
    const groundY = this._getGroundHeight(this.track, camX, camZ, state.y);

    this._activeAnchor = {
      id: 'dynamic-trackside',
      kind: 'trackside',
      zMin: state.z - 22,
      zMax: state.z + lookAhead + 24,
      zFocus: state.z + lookAhead * 0.5,
      camX,
      camY: Math.max(groundY + 2.3, state.y + 1.15),
      camZ,
      camCode: 'CAM 01',
      camLabel: 'ТРЕКОВАЯ КАМЕРА',
    };
  }

  _updateCamera(rawDt, state, inSlowMoTrigger) {
    if (!this.camera) return;

    this._camSwitchTimer += rawDt;
    if (this._cameraMode === 'auto') {
      const zoneAnchor = this._findMatchingAnchor(state.z);
      if (zoneAnchor && this._activeAnchor !== zoneAnchor) {
        this._selectShotForState(state, true);
      } else if (this._camSwitchTimer >= this._nextSwitchInterval && !zoneAnchor) {
        this._camSwitchTimer = 0;
        this._nextSwitchInterval = lerp(AUTO_SWITCH_MIN_SEC, AUTO_SWITCH_MAX_SEC, (Math.sin(this._realClock * 1.7) * 0.5 + 0.5));
        this._autoCycleIdx++;
        this._camInitialized = false;
        this._selectShotForState(state, true);
      }
    } else if (this._cameraMode === 'trackside') {
      // Reposition fixed telephoto anchor once the bike passes well beyond it
      const dist = this._activeAnchor
        ? Math.hypot(state.x - this._activeAnchor.camX, state.z - this._activeAnchor.camZ)
        : 999;
      if (!this._activeAnchor || dist > 38) {
        this._placeDynamicTracksideAnchor(state);
        this._camInitialized = false;
      }
    }

    const fwdX = Math.sin(state.yaw);
    const fwdZ = Math.cos(state.yaw);
    const rightX = Math.cos(state.yaw);
    const rightZ = -Math.sin(state.yaw);

    let targetFov = 46;
    let camLerpRate = 12;

    if (this._activeCamShot === 'trackside' || this._activeCamShot === 'drop') {
      if (!this._activeAnchor) this._placeDynamicTracksideAnchor(state);
      const a = this._activeAnchor;
      const dx = state.x - a.camX;
      const dy = state.y - a.camY;
      const dz = state.z - a.camZ;
      const dist = Math.hypot(dx, dy, dz);

      // Subtle camera-operator handheld sway
      const swayX = Math.sin(this._realClock * 1.35) * 0.08 + Math.sin(this._realClock * 2.9) * 0.025;
      const swayY = Math.cos(this._realClock * 1.1) * 0.06;

      this._desiredCamPos.set(a.camX + swayX, a.camY + swayY, a.camZ);
      this._desiredLook.set(state.x + fwdX * 1.1, state.y + 0.95, state.z + fwdZ * 1.1);

      // Telephoto zoom tightens as bike gets further (FOV 28..44)
      targetFov = clamp(44 - (dist - 8) * 0.55, 28, 44);
      camLerpRate = 18;
    } else if (this._activeCamShot === 'drone') {
      const orbitPhase = this._realClock * 0.28 + this._autoCycleIdx * 1.1;
      const lateral = 6.2 * Math.sin(orbitPhase) + (Math.sin(orbitPhase) >= 0 ? 4.2 : -4.2);
      const ahead = 8.5 + 3.0 * Math.cos(orbitPhase * 0.8);
      const height = 6.2 + state.airborne * 1.6;
      const desX = state.x + fwdX * ahead + rightX * lateral;
      const desZ = state.z + fwdZ * ahead + rightZ * lateral;
      const gY = this._getGroundHeight(this.track, desX, desZ, state.y);

      this._desiredCamPos.set(desX, Math.max(gY + 3.8, state.y + height), desZ);
      this._desiredLook.set(state.x + fwdX * 1.6, state.y + 0.85, state.z + fwdZ * 1.6);
      targetFov = 50;
      camLerpRate = 4.6;
    } else {
      // Low wheel-skimming tracking cam
      const sideSign = this._autoCycleIdx % 2 === 0 ? 1 : -1;
      const desX = state.x - fwdX * 3.8 + rightX * sideSign * 2.5;
      const desZ = state.z - fwdZ * 3.8 + rightZ * sideSign * 2.5;
      const gY = this._getGroundHeight(this.track, desX, desZ, state.y);
      const swayY = Math.sin(this._realClock * 5.2) * 0.03;

      this._desiredCamPos.set(desX, Math.max(gY + 0.55, state.y + 0.58) + swayY, desZ);
      this._desiredLook.set(state.x + fwdX * 3.2, state.y + 0.88, state.z + fwdZ * 3.2);
      targetFov = 56;
      camLerpRate = 8.2;
    }

    // Punch FOV slightly tighter during automatic slow-motion for cinematic drama
    if (inSlowMoTrigger) {
      targetFov -= 6.5;
    }
    targetFov = clamp(targetFov, 24, 62);

    if (!this._camInitialized) {
      this._currentCamPos.copy(this._desiredCamPos);
      this._lookTarget.copy(this._desiredLook);
      this._currentFov = targetFov;
      this._camInitialized = true;
    } else {
      const kPos = 1 - Math.exp(-camLerpRate * rawDt);
      const kLook = 1 - Math.exp(-12 * rawDt);
      const kFov = 1 - Math.exp(-5.5 * rawDt);
      this._currentCamPos.lerp(this._desiredCamPos, kPos);
      this._lookTarget.lerp(this._desiredLook, kLook);
      this._currentFov = lerp(this._currentFov, targetFov, kFov);
    }

    this.camera.position.copy(this._currentCamPos);
    this.camera.lookAt(this._lookTarget);

    if (Math.abs(this.camera.fov - this._currentFov) > 0.01) {
      this.camera.fov = this._currentFov;
      if (typeof this.camera.updateProjectionMatrix === 'function') {
        this.camera.updateProjectionMatrix();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Keyboard handling
  // ---------------------------------------------------------------------------

  _handleKeyDown(e) {
    if (!this.active) return;
    if (e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      this.togglePause();
    } else if (e.code === 'KeyC') {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      this.cycleCamera();
    } else if (e.code === 'KeyV') {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      this.cycleSpeed();
    } else if (e.code === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      this.stop();
      if (this.onExit) this.onExit();
    } else if (e.code === 'KeyR' || e.code === 'Enter' || e.code === 'KeyP') {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    }
  }

  // ---------------------------------------------------------------------------
  // Self-contained Broadcast HUD DOM
  // ---------------------------------------------------------------------------

  _ensureHud() {
    if (typeof document === 'undefined' || this._hud) return;
    injectStylesOnce();

    const root = document.createElement('div');
    root.id = OVERLAY_ID;
    root.innerHTML = `
      <div class="tvr-vignette"></div>
      <div class="tvr-letterbox-top"></div>
      <div class="tvr-letterbox-bottom"></div>

      <div class="tvr-topbar">
        <div class="tvr-top-left">
          <div class="tvr-pill tvr-rec-pill"><span class="tvr-rec-dot"></span><span>ТВ-РЕПЛЕЙ</span></div>
          <div class="tvr-pill tvr-cam-badge" data-role="cam-badge">CAM 01 // ТРЕКОВАЯ КАМЕРА</div>
          <div class="tvr-pill tvr-track-badge" data-role="track-badge"></div>
          <div class="tvr-pill tvr-slomo-badge" data-role="slomo-badge">SLO-MO 0.32x</div>
        </div>
        <div class="tvr-top-right">
          <div class="tvr-telemetry">
            <span class="tvr-speed-val" data-role="speed-val">0</span>
            <span class="tvr-speed-unit">КМ/Ч</span>
            <span class="tvr-divider"></span>
            <span class="tvr-time-val"><span data-role="time-cur">00:00.0</span> <span class="tvr-time-total">/ <span data-role="time-tot">00:00.0</span></span></span>
          </div>
        </div>
      </div>

      <div class="tvr-bottom">
        <div class="tvr-scrubber-row">
          <div class="tvr-scrubber" data-role="scrubber" title="Перемотка повтора">
            <div class="tvr-scrubber-track" data-role="scrubber-track">
              <div class="tvr-scrubber-fill" data-role="scrubber-fill"></div>
            </div>
            <div class="tvr-scrubber-thumb" data-role="scrubber-thumb"></div>
          </div>
        </div>
        <div class="tvr-actions">
          <div class="tvr-btn-group">
            <button type="button" class="tvr-btn" data-action="pause">ПРОБЕЛ — ПАУЗА</button>
            <button type="button" class="tvr-btn" data-action="cam">C — КАМЕРА: АВТО</button>
            <button type="button" class="tvr-btn" data-action="speed">1x</button>
            <span class="tvr-status-chip" data-role="status-chip">ЭФИР</span>
          </div>
          <div class="tvr-btn-group">
            <button type="button" class="tvr-btn tvr-btn-exit" data-action="exit">ESC — К ФИНИШУ</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(root);

    const q = (sel) => root.querySelector(sel);
    this._hud = {
      root,
      camBadge: q('[data-role="cam-badge"]'),
      trackBadge: q('[data-role="track-badge"]'),
      slomoBadge: q('[data-role="slomo-badge"]'),
      speedVal: q('[data-role="speed-val"]'),
      timeCur: q('[data-role="time-cur"]'),
      timeTot: q('[data-role="time-tot"]'),
      scrubber: q('[data-role="scrubber"]'),
      scrubberTrack: q('[data-role="scrubber-track"]'),
      scrubberFill: q('[data-role="scrubber-fill"]'),
      scrubberThumb: q('[data-role="scrubber-thumb"]'),
      pauseBtn: q('[data-action="pause"]'),
      camBtn: q('[data-action="cam"]'),
      speedBtn: q('[data-action="speed"]'),
      statusChip: q('[data-role="status-chip"]'),
      exitBtn: q('[data-action="exit"]'),
    };

    this._hud.pauseBtn.addEventListener('click', () => this.togglePause());
    this._hud.camBtn.addEventListener('click', () => this.cycleCamera());
    this._hud.speedBtn.addEventListener('click', () => this.cycleSpeed());
    this._hud.exitBtn.addEventListener('click', () => {
      this.stop();
      if (this.onExit) this.onExit();
    });

    this._hud.scrubber.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this._scrubbing = true;
      this._seekFromClientX(e.clientX);
      window.addEventListener('pointermove', this._onScrubMoveBound);
      window.addEventListener('pointerup', this._onScrubUpBound);
      window.addEventListener('pointercancel', this._onScrubUpBound);
    });
  }

  _handleScrubMove(e) {
    if (!this._scrubbing) return;
    this._seekFromClientX(e.clientX);
  }

  _handleScrubUp() {
    this._scrubbing = false;
    window.removeEventListener('pointermove', this._onScrubMoveBound);
    window.removeEventListener('pointerup', this._onScrubUpBound);
    window.removeEventListener('pointercancel', this._onScrubUpBound);
  }

  _seekFromClientX(clientX) {
    if (!this._hud?.scrubber || this._duration <= 0) return;
    const rect = this._hud.scrubber.getBoundingClientRect();
    if (rect.width <= 1) return;
    const frac = clamp((clientX - rect.left) / rect.width, 0, 1);
    this._t = frac * this._duration;
    this._finishHoldTimer = 0;
    this._camInitialized = false;
    this._activeAnchor = null;
    const state = this._sampleAt(this._t);
    this._selectShotForState(state, true);
    this._updateHudDynamic(state, true);
  }

  _renderZoneMarkers() {
    if (!this._hud?.scrubberTrack || this._samples.length < 2 || this._duration <= 0) return;
    const existing = this._hud.scrubberTrack.querySelectorAll('.tvr-zone-marker');
    for (let i = 0; i < existing.length; i++) existing[i].remove();

    for (let zi = 0; zi < this._slowMoZones.length; zi++) {
      const zone = this._slowMoZones[zi];
      const targetZ = 0.5 * (zone.zMin + zone.zMax);
      let bestSample = null;
      let bestDiff = Infinity;
      for (let i = 0; i < this._samples.length; i++) {
        const d = Math.abs(this._samples[i].z - targetZ);
        if (d < bestDiff) {
          bestDiff = d;
          bestSample = this._samples[i];
        }
      }
      if (bestSample && bestDiff < 18) {
        const pct = clamp((bestSample.t / this._duration) * 100, 0, 100);
        const marker = document.createElement('div');
        marker.className = 'tvr-zone-marker';
        marker.style.left = `${pct.toFixed(2)}%`;
        this._hud.scrubberTrack.appendChild(marker);
      }
    }
  }

  _updateHudStatic() {
    if (!this._hud) return;
    this._hud.trackBadge.textContent = this.trackName;
    this._hud.timeTot.textContent = formatReplayTime(this._duration);
    this._hud.pauseBtn.textContent = this.paused ? 'ПРОБЕЛ — ПУСК' : 'ПРОБЕЛ — ПАУЗА';
    this._hud.camBtn.textContent = `C — КАМЕРА: ${CAMERA_MODE_LABELS[this._cameraMode] || 'АВТО'}`;
    this._hud.speedBtn.textContent = `${this._userSpeed}x`;
    if (this.paused) {
      this._hud.statusChip.textContent = 'ПАУЗА';
      this._hud.statusChip.classList.add('is-paused');
    } else {
      this._hud.statusChip.textContent = 'ЭФИР';
      this._hud.statusChip.classList.remove('is-paused');
    }
  }

  _updateHudDynamic(state, force) {
    if (!this._hud || !state) return;

    const camStr = `${this._activeCamCode} // ${this._activeCamLabel}`;
    if (force || camStr !== this._lastHudCamStr) {
      this._hud.camBadge.textContent = camStr;
      this._lastHudCamStr = camStr;
    }

    const kmh = String(Math.round(Math.max(0, state.speed * 3.6)));
    if (force || kmh !== this._lastHudSpeedStr) {
      this._hud.speedVal.textContent = kmh;
      this._lastHudSpeedStr = kmh;
    }

    const timeStr = formatReplayTime(state.t);
    if (force || timeStr !== this._lastHudTimeStr) {
      this._hud.timeCur.textContent = timeStr;
      this._lastHudTimeStr = timeStr;
    }

    const pct = this._duration > 0 ? clamp((state.t / this._duration) * 100, 0, 100) : 0;
    const pctStr = `${pct.toFixed(2)}%`;
    this._hud.scrubberFill.style.width = pctStr;
    this._hud.scrubberThumb.style.left = pctStr;

    const showSlowMo = this._autoSlowMoFactor < 0.72;
    if (force || showSlowMo !== this._lastHudSlowMo) {
      this._hud.slomoBadge.classList.toggle('is-visible', showSlowMo);
      this._lastHudSlowMo = showSlowMo;
    }
    if (showSlowMo) {
      this._hud.slomoBadge.textContent = `SLO-MO ${this._autoSlowMoFactor.toFixed(2)}x`;
    }
  }
}
