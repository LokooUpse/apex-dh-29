import { isNodeRendererActive } from './TSLMaterialUtils.js';
import { createGhostHologramTSL } from './TSLVfxShaders.js';
/**
 * GhostReplaySystem.js
 * Lightweight Personal Best (PB) Ghost Recording, Interpolation,
 * Sector Split Delta Tracking, Procedural Reference Pace Ghost &
 * Translucent Holographic Ghost Bike.
 *
 * Pure ES module — ZERO bare 'three' imports (accepts THREE in constructor).
 */

import { mergeStaticMeshesInGroup } from './GeometryMergeUtils.js';

const STORAGE_KEY_PREFIX = 'apex_dh29_v19_pb_';
const MEDAL_STORAGE_KEY_PREFIX = 'apex_dh29_medals_v1_';
const MEDAL_TIERS = ['bronze', 'silver', 'gold', 'author'];
const DEFAULT_MEDAL_RANKS = { none: 0, bronze: 1, silver: 2, gold: 3, author: 4 };
const DEFAULT_TRACK_ID = 'roseline-classic';
const DEFAULT_CHECKPOINTS = [500, 1000, 1500];
const SAMPLE_INTERVAL_SEC = 0.04; // 25 Hz
const MAX_SAMPLES = 4500; // 3 minutes at 25 Hz (compact numeric tuples)
const GHOST_COLOR = 0xff55ab;
const REFERENCE_GHOST_COLOR = 0x8ec5e6; // Softened alpine cyan-silver hologram for first-run reference pace ghost
const GHOST_OPACITY = 0.58;
const REFERENCE_PACE_SEC = 135.0; // Default procedural reference pace (~135s for 2km v19 tracks)
const GHOST_FADE_DURATION_SEC = 0.8; // Smooth post-finish fade-out duration
const PROXIMITY_FADE_START_M = 2.8; // Start fading ghost when closer than 2.8m to player bike
const PROXIMITY_FADE_END_M = 1.1; // Fully transparent when closer than 1.1m to player bike
const WHEEL_RADIUS_M = 0.36; // 29" DH wheel radius matching ghost mesh & bike assembly

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Shortest-arc linear interpolation for Euler angles (radians).
 */
function lerpAngle(a, b, t) {
  let diff = (b - a) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  else if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Non-uniform Catmull-Rom / cubic Hermite interpolation over 4 samples
 * (sM1, s0, s1, sP1) for tuple index `c`.
 * Uses time-normalized finite-difference tangents with endpoint clamping so
 * jump arcs stay smooth and accurate while irregular finishSample intervals
 * cannot cause overshoot.
 */
function hermiteCatmullRom(sM1, s0, s1, sP1, c, u, hasPrev, hasNext) {
  const p0 = s0[c];
  const p1 = s1[c];
  const h = s1[0] - s0[0];
  if (h <= 1e-6) return lerp(p0, p1, u);

  const secant = (p1 - p0) / h;

  let m0;
  if (hasPrev) {
    const hPrev = s0[0] - sM1[0];
    m0 = hPrev > 1e-6 ? 0.5 * ((p0 - sM1[c]) / hPrev + secant) : secant;
  } else {
    m0 = secant;
  }

  let m1;
  if (hasNext) {
    const hNext = sP1[0] - s1[0];
    m1 = hNext > 1e-6 ? 0.5 * (secant + (sP1[c] - p1) / hNext) : secant;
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

/**
 * Resolve track startZ, finishZ, and checkpoints from options or track.manifest
 * (falling back to top-level track fields and safe defaults).
 */
function resolveTrackMeta(options, track) {
  const manifest = track && track.manifest && typeof track.manifest === 'object' ? track.manifest : null;

  const pickNumber = (...vals) => {
    for (let i = 0; i < vals.length; i++) {
      if (typeof vals[i] === 'number' && Number.isFinite(vals[i])) return vals[i];
    }
    return null;
  };

  const startZ = pickNumber(
    manifest && manifest.startZ,
    track && track.startZ,
    track && track.startPose && track.startPose.z
  ) ?? 8;

  const explicitFinishZ = pickNumber(
    manifest && manifest.finishZ,
    track && track.finishZ
  );
  const trackLen = pickNumber(
    manifest && manifest.length,
    track && track.length
  );
  const finishZ = explicitFinishZ !== null
    ? explicitFinishZ
    : (trackLen !== null && trackLen > 0 ? startZ + trackLen : 700);

  let checkpoints = null;
  if (options && Array.isArray(options.checkpoints) && options.checkpoints.length > 0) {
    checkpoints = options.checkpoints.slice();
  } else if (manifest && Array.isArray(manifest.checkpoints) && manifest.checkpoints.length > 0) {
    checkpoints = manifest.checkpoints.slice();
  } else if (track && Array.isArray(track.checkpoints) && track.checkpoints.length > 0) {
    checkpoints = track.checkpoints.slice();
  } else {
    checkpoints = DEFAULT_CHECKPOINTS.slice();
  }

  return { startZ, finishZ, checkpoints };
}

/**
 * Extract compact 11-tuple fields from a physics state snapshot.
 */
function readStateSpeedMs(state) {
  if (typeof state.speedMs === 'number' && Number.isFinite(state.speedMs)) {
    return state.speedMs;
  }
  if (typeof state.speed === 'number' && Number.isFinite(state.speed)) {
    return state.speed;
  }
  if (typeof state.speedKmh === 'number' && Number.isFinite(state.speedKmh)) {
    return state.speedKmh / 3.6;
  }
  return 0;
}

export class GhostReplaySystem {
  /**
   * @param {typeof import('three') | null} THREE
   * @param {import('three').Scene | null} scene
   * @param {object} [options]
   * @param {string} [options.trackId] Optional track ID (defaults to track.manifest.trackId or 'roseline-classic')
   * @param {string} [options.storageKey] Optional explicit storage key override (defaults to `apex_dh29_v19_pb_${trackId}`)
   * @param {number[]} [options.checkpoints] Defaults to track.manifest.checkpoints / track.checkpoints / [500, 1000, 1500]
   * @param {number} [options.sampleIntervalSec=0.04]
   * @param {number} [options.color=0xff55ab]
   * @param {number} [options.referenceColor=0x8ec5e6]
   * @param {number} [options.opacity=0.28]
   * @param {number} [options.referencePaceSec] Defaults to track.manifest.silverSec or 135.0
   * @param {object} [options.track] Optional track helper ({ manifest, getTrackCenterAtZ, getSurfaceAt, startZ, finishZ, startPose })
   */
  constructor(THREE, scene, options = {}) {
    this.THREE = THREE || null;
    this.scene = scene || null;
    this.options = options || {};

    this._track = options.track || null;
    this._trackId = options.trackId || this._track?.manifest?.trackId || DEFAULT_TRACK_ID;
    this._explicitStorageKey = typeof options.storageKey === 'string' && options.storageKey
      ? options.storageKey
      : null;
    this._storageKey = this._explicitStorageKey || `${STORAGE_KEY_PREFIX}${this._trackId}`;

    const meta = resolveTrackMeta(options, this._track);
    this._startZ = meta.startZ;
    this._finishZ = meta.finishZ;
    this._checkpoints = meta.checkpoints;

    this._sampleInterval = typeof options.sampleIntervalSec === 'number' && options.sampleIntervalSec > 0
      ? options.sampleIntervalSec
      : SAMPLE_INTERVAL_SEC;
    this._ghostColor = options.color !== undefined ? options.color : GHOST_COLOR;
    this._referenceColor = options.referenceColor !== undefined ? options.referenceColor : REFERENCE_GHOST_COLOR;
    this._ghostOpacity = typeof options.opacity === 'number' ? options.opacity : GHOST_OPACITY;
    const manifestSilver = this._track?.manifest?.silverSec;
    this._referencePaceSec = typeof options.referencePaceSec === 'number' && options.referencePaceSec > 0
      ? options.referencePaceSec
      : (typeof manifestSilver === 'number' && Number.isFinite(manifestSilver) && manifestSilver > 0
        ? manifestSilver
        : REFERENCE_PACE_SEC);

    this._disposed = false;
    this._userEnabled = true;
    this._runActive = false;
    this._fadingOut = false;
    this._fadeAlpha = 1.0;
    this._appliedAlpha = 1.0;
    this._wheelSpinAngle = 0;
    this._holoTime = 0;

    // ─── Player Personal Best ────────────────────────────────────
    this._playerPbTimeSec = null;
    this._playerPbSplits = null; // (number | null)[] matching checkpoints length

    // ─── Active Ghost Playback State (Player PB if exists, else 52s Reference) ─
    this._pbTimeSec = null;
    this._pbSplits = null; // (number | null)[] matching checkpoints length
    // Array<[t, x, y, z, yaw, pitch, roll, whip, fork, rear, speed]>
    this._pbSamples = [];
    this._isReferenceGhost = false;

    // ─── Current Run Recording State ─────────────────────────────
    this._runSamples = [];
    this._lastCompletedRunSamples = null;
    this._runSplits = new Array(this._checkpoints.length).fill(null);
    this._nextCheckpointIdx = 0;
    this._lastSampleTime = -Infinity;
    this._cursor = 0; // Playback scan hint

    // ─── Pre-allocated latest raw physics state for true finishSample (zero GC) ─
    this._lastRawValid = false;
    this._lastRawT = 0;
    this._lastRawX = 0;
    this._lastRawY = 0;
    this._lastRawZ = 0;
    this._lastRawYaw = 0;
    this._lastRawPitch = 0;
    this._lastRawRoll = 0;
    this._lastRawWhip = 0;
    this._lastRawFork = 0.12;
    this._lastRawRear = 0.12;
    this._lastRawSpeed = 0;

    // ─── Pre-allocated update() result containers (zero per-frame GC) ────
    this._updateResult = { splitEvent: null };
    this._splitEventObj = { sectorIndex: 0, timeSec: 0, deltaSec: null };

    // ─── Three.js Holographic Ghost Bike ─────────────────────────
    this._ghostGroup = null;
    this._ghostBodyGroup = null;
    this._frontWheelMount = null;
    this._frontWheelSpin = null;
    this._rearWheelSpin = null;
    this._forkGroup = null;
    this._forkL = null;
    this._forkR = null;
    this._shaderMaterial = null;
    this._geometries = [];
    this._materials = [];
    this._materialBaseOpacities = [];

    this._loadPB();

    // Generate built-in Silver Reference Pace Ghost only when the player has NO saved PB ghost yet
    if (this._pbSamples.length < 2 && this._track) {
      this._buildReferenceGhost();
    }

    this._buildGhostMesh();
    this._applyGhostColorAndOpacity(this._fadeAlpha);
  }

  // ═══════════════════════════════════════════════════════════════
  //  PER-TRACK SWITCHING & PB LOOKUP
  // ═══════════════════════════════════════════════════════════════
  /**
   * Returns the saved Personal Best time (in seconds) for a given track ID,
   * or null if no saved PB exists in localStorage.
   * @param {string} [trackId='roseline-classic']
   * @returns {number | null}
   */
  static getSavedPBTime(trackId = DEFAULT_TRACK_ID) {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return null;
      const id = trackId || DEFAULT_TRACK_ID;
      const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${id}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const t =
        typeof parsed.playerPbTimeSec === 'number' && Number.isFinite(parsed.playerPbTimeSec) && parsed.playerPbTimeSec > 0
          ? parsed.playerPbTimeSec
          : typeof parsed.pbTimeSec === 'number' && Number.isFinite(parsed.pbTimeSec) && parsed.pbTimeSec > 0
            ? parsed.pbTimeSec
            : null;
      return t;
    } catch {
      return null;
    }
  }

  /**
   * Instance helper delegating to GhostReplaySystem.getSavedPBTime(trackId).
   * @param {string} [trackId=this._trackId]
   * @returns {number | null}
   */
  getSavedPBTime(trackId = this._trackId) {
    return GhostReplaySystem.getSavedPBTime(trackId);
  }

  /**
   * Returns a safe default medal/split record structure.
   * @returns {{ bestTimeSec: number | null, bestSplits: number[], bestSectorTimes: number[], bestMedal: string | null, unlockedMedals: { bronze: boolean, silver: boolean, gold: boolean, author: boolean } }}
   */
  static _createEmptyTrackRecord() {
    return {
      bestTimeSec: null,
      bestSplits: [],
      bestSectorTimes: [],
      bestMedal: null,
      unlockedMedals: {
        bronze: false,
        silver: false,
        gold: false,
        author: false,
      },
    };
  }

  /**
   * Returns the persisted medal & split record for a track ID, syncing bestTimeSec
   * with any existing PB stored in the legacy ghost storage key.
   * @param {string} [trackId=this._trackId]
   * @returns {{ bestTimeSec: number | null, bestSplits: number[], bestSectorTimes: number[], bestMedal: string | null, unlockedMedals: { bronze: boolean, silver: boolean, gold: boolean, author: boolean } }}
   */
  getTrackRecord(trackId = this._trackId) {
    const id = trackId || this._trackId || DEFAULT_TRACK_ID;
    const record = GhostReplaySystem._createEmptyTrackRecord();
    try {
      if (typeof localStorage !== 'undefined' && localStorage) {
        const raw = localStorage.getItem(`${MEDAL_STORAGE_KEY_PREFIX}${id}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            if (typeof parsed.bestTimeSec === 'number' && Number.isFinite(parsed.bestTimeSec) && parsed.bestTimeSec > 0) {
              record.bestTimeSec = round3(parsed.bestTimeSec);
            }
            if (Array.isArray(parsed.bestSplits)) {
              record.bestSplits = parsed.bestSplits.map((v) =>
                typeof v === 'number' && Number.isFinite(v) && v >= 0 ? round3(v) : null
              );
            }
            if (Array.isArray(parsed.bestSectorTimes)) {
              record.bestSectorTimes = parsed.bestSectorTimes.map((v) =>
                typeof v === 'number' && Number.isFinite(v) && v >= 0 ? round3(v) : null
              );
            }
            if (typeof parsed.bestMedal === 'string' && MEDAL_TIERS.includes(parsed.bestMedal.toLowerCase())) {
              record.bestMedal = parsed.bestMedal.toLowerCase();
            }
            if (parsed.unlockedMedals && typeof parsed.unlockedMedals === 'object') {
              for (const tier of MEDAL_TIERS) {
                record.unlockedMedals[tier] = Boolean(parsed.unlockedMedals[tier]);
              }
            }
          }
        }
      }
    } catch {
      // Gracefully ignore storage read/parse errors
    }

    // Sync bestTimeSec, splits, and medal tier with existing PB ghost storage if present and better
    const savedPb = GhostReplaySystem.getSavedPBTime(id);
    if (savedPb !== null && (record.bestTimeSec === null || savedPb < record.bestTimeSec)) {
      record.bestTimeSec = round3(savedPb);
      // Copy legacy splits if record.bestSplits is empty
      if (record.bestSplits.length === 0) {
        try {
          if (typeof localStorage !== 'undefined' && localStorage) {
            const rawLegacy = localStorage.getItem(`${STORAGE_KEY_PREFIX}${id}`);
            if (rawLegacy) {
              const parsedLegacy = JSON.parse(rawLegacy);
              const legacySplits = Array.isArray(parsedLegacy?.playerPbSplits)
                ? parsedLegacy.playerPbSplits
                : (Array.isArray(parsedLegacy?.pbSplits) ? parsedLegacy.pbSplits : null);
              if (legacySplits && legacySplits.length > 0) {
                record.bestSplits = legacySplits.map((v) =>
                  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? round3(v) : null
                );
              }
            }
          }
        } catch {
          // Ignore legacy split read errors
        }
      }
      // Evaluate and unlock matching medal tier using track manifest thresholds when available
      const manifest = (this._trackId === id && this._track?.manifest) ? this._track.manifest : null;
      if (manifest) {
        const tiers = [
          ['author', manifest.authorSec],
          ['gold', manifest.goldSec],
          ['silver', manifest.silverSec],
          ['bronze', manifest.bronzeSec],
        ];
        let matchedTier = null;
        for (let i = 0; i < tiers.length; i++) {
          const [tName, tSec] = tiers[i];
          if (typeof tSec === 'number' && Number.isFinite(tSec) && tSec > 0 && record.bestTimeSec <= tSec) {
            matchedTier = tName;
            break;
          }
        }
        if (matchedTier) {
          const matchedRank = DEFAULT_MEDAL_RANKS[matchedTier] || 0;
          const prevRank = DEFAULT_MEDAL_RANKS[String(record.bestMedal || '').toLowerCase()] || 0;
          if (matchedRank > prevRank) {
            record.bestMedal = matchedTier;
          }
          for (const tier of MEDAL_TIERS) {
            const tierRank = DEFAULT_MEDAL_RANKS[tier] || 0;
            if (tierRank > 0 && tierRank <= matchedRank) {
              record.unlockedMedals[tier] = true;
            }
          }
        }
      }
    }

    return record;
  }

  /**
   * Returns a map of `{ [trackId]: record }` for the supplied list of track IDs.
   * @param {string[]} trackIds
   * @returns {Record<string, { bestTimeSec: number | null, bestSplits: number[], bestSectorTimes: number[], bestMedal: string | null, unlockedMedals: { bronze: boolean, silver: boolean, gold: boolean, author: boolean } }>}
   */
  getAllTrackRecords(trackIds) {
    const out = {};
    if (!Array.isArray(trackIds)) return out;
    for (const id of trackIds) {
      if (typeof id === 'string' && id.length > 0) {
        out[id] = this.getTrackRecord(id);
      }
    }
    return out;
  }

  /**
   * Persists a completed run's time, cumulative sector splits, element-wise best
   * sector times, and unlocked medal tier to per-track localStorage metadata.
   * @param {{ trackId?: string, timeSec: number, splits?: (number | null)[], medalTier?: string | null, medalRankFn?: (tier: string | null) => number }} params
   * @returns {{ isNewPB: boolean, isNewMedal: boolean, previousMedal: string | null, currentMedal: string | null, unlockedTier: string | null, saved: boolean }}
   */
  recordRunResult({ trackId, timeSec, splits, medalTier = null, medalRankFn = null } = {}) {
    const id = trackId || this._trackId || DEFAULT_TRACK_ID;
    const record = this.getTrackRecord(id);

    const validTime = typeof timeSec === 'number' && Number.isFinite(timeSec) && timeSec > 0;
    const isNewPB = validTime && (record.bestTimeSec === null || timeSec < record.bestTimeSec);
    if (isNewPB) {
      record.bestTimeSec = round3(timeSec);
    }

    // Update cumulative bestSplits (on new PB or if none saved) and element-wise bestSectorTimes
    if (Array.isArray(splits) && splits.length > 0) {
      const normalizedSplits = splits.map((v) =>
        typeof v === 'number' && Number.isFinite(v) && v >= 0 ? round3(v) : null
      );
      if (isNewPB || record.bestSplits.length === 0) {
        record.bestSplits = normalizedSplits.slice();
      }
      let prevCum = 0;
      for (let i = 0; i < normalizedSplits.length; i++) {
        const cum = normalizedSplits[i];
        if (cum === null) {
          prevCum = null;
          continue;
        }
        if (prevCum !== null) {
          const sectorTime = round3(Math.max(0, cum - prevCum));
          const existing = record.bestSectorTimes[i];
          if (typeof existing !== 'number' || !Number.isFinite(existing) || sectorTime < existing) {
            record.bestSectorTimes[i] = sectorTime;
          }
        }
        prevCum = cum;
      }
    }

    const rankOf = typeof medalRankFn === 'function'
      ? (t) => {
        const r = Number(medalRankFn(t));
        return Number.isFinite(r) ? r : 0;
      }
      : (t) => DEFAULT_MEDAL_RANKS[String(t || '').toLowerCase()] || 0;

    const rawTier = typeof medalTier === 'string' ? medalTier.toLowerCase() : null;
    const validTier = rawTier && MEDAL_TIERS.includes(rawTier) ? rawTier : null;
    const previousMedal = record.bestMedal;
    const prevRank = rankOf(previousMedal);
    const newRank = validTier ? rankOf(validTier) : 0;
    const isNewMedal = Boolean(validTier && newRank > prevRank);

    if (isNewMedal) {
      record.bestMedal = validTier;
    }

    if (validTier) {
      for (const tier of MEDAL_TIERS) {
        const tierRank = rankOf(tier);
        if (tierRank > 0 && tierRank <= newRank) {
          record.unlockedMedals[tier] = true;
        }
      }
    }

    let saved = false;
    const serialized = JSON.stringify(record);
    const medalKey = `${MEDAL_STORAGE_KEY_PREFIX}${id}`;
    try {
      if (typeof localStorage !== 'undefined' && localStorage) {
        localStorage.setItem(medalKey, serialized);
        saved = true;
      }
    } catch (err) {
      if (err && err.name === 'QuotaExceededError') {
        this._warnQuotaOnce(err);
        if (this._pruneOldestOtherGhostSamples(id)) {
          try {
            localStorage.setItem(medalKey, serialized);
            saved = true;
          } catch {
            saved = false;
          }
        }
      }
    }

    return {
      isNewPB,
      isNewMedal,
      previousMedal,
      currentMedal: record.bestMedal,
      unlockedTier: isNewMedal ? validTier : null,
      saved,
    };
  }

  /**
   * Switches the active track for per-track PB storage, checkpoints, and
   * reference ghost generation. Stops any active recording/playback.
   * @param {object} track Track object ({ manifest, getTrackCenterAtZ, getSurfaceAt, startZ, finishZ, startPose })
   * @param {string} [trackId] Explicit track ID (defaults to track.manifest.trackId or 'roseline-classic')
   */
  setTrack(track, trackId) {
    this._track = track || null;
    this._trackId = trackId || this._track?.manifest?.trackId || DEFAULT_TRACK_ID;
    this._storageKey = this._explicitStorageKey || `${STORAGE_KEY_PREFIX}${this._trackId}`;

    const meta = resolveTrackMeta(null, this._track);
    this._startZ = meta.startZ;
    this._finishZ = meta.finishZ;
    this._checkpoints = meta.checkpoints;

    const manifestSilver = this._track?.manifest?.silverSec;
    this._referencePaceSec = typeof manifestSilver === 'number' && Number.isFinite(manifestSilver) && manifestSilver > 0
      ? manifestSilver
      : REFERENCE_PACE_SEC;

    this.stopRun();

    // Reset cached PB and active ghost state before loading the new track
    this._playerPbTimeSec = null;
    this._playerPbSplits = null;
    this._pbTimeSec = null;
    this._pbSplits = null;
    this._pbSamples = [];
    this._isReferenceGhost = false;

    this._loadPB();

    if (this._pbSamples.length < 2 && this._track) {
      this._buildReferenceGhost();
    }

    this._applyGhostColorAndOpacity(1.0);
  }

  // ═══════════════════════════════════════════════════════════════
  //  PERSISTENCE (localStorage, strictly try/catch guarded)
  // ═══════════════════════════════════════════════════════════════
  _loadPB() {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return;
      const raw = localStorage.getItem(this._storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;

      const normalizeSplits = (arr) => (
        Array.isArray(arr) && arr.length > 0
          ? arr.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null))
          : null
      );

      const loadedPlayerTime =
        typeof parsed.playerPbTimeSec === 'number' && Number.isFinite(parsed.playerPbTimeSec) && parsed.playerPbTimeSec > 0
          ? parsed.playerPbTimeSec
          : typeof parsed.pbTimeSec === 'number' && Number.isFinite(parsed.pbTimeSec) && parsed.pbTimeSec > 0
            ? parsed.pbTimeSec
            : null;
      const loadedPlayerSplits = normalizeSplits(parsed.playerPbSplits) || normalizeSplits(parsed.pbSplits);

      if (loadedPlayerTime !== null) {
        this._playerPbTimeSec = loadedPlayerTime;
      }
      if (loadedPlayerSplits !== null) {
        this._playerPbSplits = loadedPlayerSplits;
      }

      const rawSamples = Array.isArray(parsed.pbSamples)
        ? parsed.pbSamples.filter((row) => (
          Array.isArray(row) &&
          row.length >= 7 &&
          typeof row[0] === 'number' &&
          Number.isFinite(row[0])
        ))
        : [];

      const slicedSamples = rawSamples.length > MAX_SAMPLES ? rawSamples.slice(0, MAX_SAMPLES) : rawSamples;

      // Backward-compatible migration: upgrade legacy 7-tuples to 11-tuples
      // [t, x, y, z, yaw, pitch, roll, whip, fork, rear, speed]
      const migratedSamples = slicedSamples.map((row, idx) => {
        const t = Number(row[0]) || 0;
        const x = Number(row[1]) || 0;
        const y = Number(row[2]) || 0;
        const z = Number(row[3]) || 0;
        const yaw = Number(row[4]) || 0;
        const pitch = Number(row[5]) || 0;
        const roll = Number(row[6]) || 0;
        const whip = row.length >= 8 && typeof row[7] === 'number' && Number.isFinite(row[7]) ? row[7] : 0;
        const fork = row.length >= 9 && typeof row[8] === 'number' && Number.isFinite(row[8]) ? row[8] : 0.12;
        const rear = row.length >= 10 && typeof row[9] === 'number' && Number.isFinite(row[9]) ? row[9] : 0.12;

        let speed;
        if (row.length >= 11 && typeof row[10] === 'number' && Number.isFinite(row[10])) {
          speed = row[10];
        } else if (idx > 0) {
          const prev = slicedSamples[idx - 1];
          const dt = t - (Number(prev[0]) || 0);
          speed = dt > 1e-4
            ? round2(Math.hypot(x - (Number(prev[1]) || 0), y - (Number(prev[2]) || 0), z - (Number(prev[3]) || 0)) / dt)
            : 0;
        } else {
          speed = 0;
        }

        return [t, x, y, z, yaw, pitch, roll, whip, fork, rear, speed];
      });

      // Immediate Player PB Ghost: ALWAYS race the player's own saved PB ghost
      // if one exists (even if slower than the 52.0s reference pace).
      const ghostTime =
        typeof parsed.pbTimeSec === 'number' && Number.isFinite(parsed.pbTimeSec) && parsed.pbTimeSec > 0
          ? parsed.pbTimeSec
          : loadedPlayerTime;

      if (migratedSamples.length >= 2 && ghostTime !== null) {
        this._pbTimeSec = ghostTime;
        this._pbSplits = normalizeSplits(parsed.pbSplits) || loadedPlayerSplits;
        this._pbSamples = migratedSamples;
        this._isReferenceGhost = false;
      }
    } catch {
      // Gracefully ignore in private browsing, quota errors, or headless Node
    }
  }

  _warnQuotaOnce(err) {
    const now = Date.now();
    if (this._lastQuotaWarnMs && now - this._lastQuotaWarnMs < 30000) return;
    this._lastQuotaWarnMs = now;
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('[GhostReplaySystem] localStorage quota exceeded; pruning oldest other track ghost samples.', err?.message || err);
    }
  }

  _pruneOldestOtherGhostSamples(currentTrackId) {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return false;
      const currentKey = `${STORAGE_KEY_PREFIX}${currentTrackId || this._trackId || DEFAULT_TRACK_ID}`;
      let candidateKey = null;
      let candidateCount = -1;
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(STORAGE_KEY_PREFIX) || key === currentKey || key === this._storageKey) continue;
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch {
          continue;
        }
        if (parsed && Array.isArray(parsed.pbSamples) && parsed.pbSamples.length > 0) {
          // Prune the first/oldest matching non-current track ghost sample array
          candidateKey = key;
          candidateCount = parsed.pbSamples.length;
          parsed.pbSamples = [];
          localStorage.setItem(key, JSON.stringify(parsed));
          return candidateCount > 0;
        }
      }
      return Boolean(candidateKey);
    } catch {
      return false;
    }
  }

  _savePB() {
    if (typeof localStorage === 'undefined' || !localStorage) return false;
    const hasPlayerGhost = !this._isReferenceGhost && this._pbSamples.length >= 2;
    const cappedSamples = hasPlayerGhost
      ? (this._pbSamples.length > MAX_SAMPLES ? this._pbSamples.slice(0, MAX_SAMPLES) : this._pbSamples)
      : [];

    const effectivePlayerTime = this._playerPbTimeSec !== null ? this._playerPbTimeSec : null;
    const effectivePlayerSplits = this._playerPbSplits
      ? this._playerPbSplits.map((v) => (typeof v === 'number' ? round3(v) : null))
      : null;

    const payload = {
      schemaVersion: 4,
      pbTimeSec: effectivePlayerTime !== null ? round3(effectivePlayerTime) : null,
      pbSplits: effectivePlayerSplits,
      playerPbTimeSec: effectivePlayerTime !== null ? round3(effectivePlayerTime) : null,
      playerPbSplits: effectivePlayerSplits,
      pbSamples: cappedSamples,
    };
    const serialized = JSON.stringify(payload);
    try {
      localStorage.setItem(this._storageKey, serialized);
      return true;
    } catch (err) {
      if (err && err.name === 'QuotaExceededError') {
        this._warnQuotaOnce(err);
        if (this._pruneOldestOtherGhostSamples(this._trackId)) {
          try {
            localStorage.setItem(this._storageKey, serialized);
            return true;
          } catch {
            return false;
          }
        }
      }
      return false;
    }
  }

  // ═══════════════════════════════════════════════════════════════
  //  PROCEDURAL REFERENCE SILVER PACE GHOST (52.0s organic pacing)
  // ═══════════════════════════════════════════════════════════════
  _buildReferenceGhost() {
    const track = this._track;
    if (!track || typeof track.getTrackCenterAtZ !== 'function') return;

    const startZ = this._startZ;
    const finishZ = this._finishZ;
    const courseSpan = finishZ - startZ;
    if (courseSpan <= 0) return;

    const totalSec = this._referencePaceSec;
    const dt = this._sampleInterval;

    const getPointAtZ = (z) => {
      const c = track.getTrackCenterAtZ(z) || { cx: 0, cy: 0, yaw: 0, bankAngle: 0 };
      const x = typeof c.cx === 'number' && Number.isFinite(c.cx) ? c.cx : 0;
      let y = typeof c.cy === 'number' && Number.isFinite(c.cy) ? c.cy : 0;
      if (typeof track.getSurfaceAt === 'function') {
        const surf = track.getSurfaceAt(x, z);
        if (surf && typeof surf.y === 'number' && Number.isFinite(surf.y)) {
          y = surf.y;
        }
      }
      const yaw = typeof c.yaw === 'number' && Number.isFinite(c.yaw) ? c.yaw : 0;
      const bankAngle = typeof c.bankAngle === 'number' && Number.isFinite(c.bankAngle) ? c.bankAngle : 0;
      return { x, y, z, yaw, bankAngle };
    };

    // Build organic downhill pacing table (time vs normalized progress [0, 1])
    // - Smooth launch acceleration over first ~8% of course
    // - Slightly faster on steep drops (negative dy/dz) and flowing berms (|bankAngle|)
    // - Realistic slight speed check in tight chicanes (|dyaw/dz|) and technical rock-garden waves
    // - Normalized so the ghost crosses finishZ cleanly at totalSec (silverSec / 135.0s)
    const segCount = clamp(Math.round(courseSpan / 5), 256, 512);
    const dp = 1 / segCount;
    const rawTimes = new Float64Array(segCount + 1);
    const rampP = 0.08;
    const dzEps = 0.5;

    for (let k = 0; k < segCount; k++) {
      const pMid = (k + 0.5) * dp;
      const zMid = startZ + courseSpan * pMid;
      const pA = getPointAtZ(Math.max(startZ, zMid - dzEps));
      const pB = getPointAtZ(Math.min(finishZ, zMid + dzEps));
      const dx = pB.x - pA.x;
      const dz = pB.z - pA.z;
      const arcLen = Math.max(1e-4, Math.hypot(dx, dz));
      const slope = (pB.y - pA.y) / arcLen; // negative downhill

      let yawDiff = (pB.yaw - pA.yaw) % (Math.PI * 2);
      if (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      else if (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      const curvature = Math.abs(yawDiff) / arcLen;
      const bankMag = Math.abs(0.5 * (pA.bankAngle + pB.bankAngle));

      // Launch ramp: accelerates smoothly off the start gate
      const launchMult = pMid < rampP
        ? 0.28 + 0.72 * Math.sin((pMid / rampP) * (Math.PI * 0.5))
        : 1.0;

      // Steep drop bonus (+up to ~14%) + flowing berm carry (+up to ~8%)
      const steepBonus = clamp((-slope - 0.08) * 0.85, -0.06, 0.14);
      const bermBonus = clamp(bankMag * 0.28, 0, 0.08);
      // Chicane / tight turn speed check (-up to ~16%)
      const chicaneCheck = clamp(curvature * 1.15, 0, 0.16);
      // Subtle organic rock-garden / cadence modulation
      const cadenceMod = 0.04 * Math.sin(pMid * Math.PI * 5.7 + 0.4)
        - 0.03 * Math.cos(pMid * Math.PI * 10.3);

      const terrainFactor = clamp(1.0 + steepBonus + bermBonus - chicaneCheck + cadenceMod, 0.78, 1.24);
      const speedRel = Math.max(0.22, launchMult * terrainFactor);
      rawTimes[k + 1] = rawTimes[k] + dp / speedRel;
    }

    const totalRaw = rawTimes[segCount] || 1;
    const normTimes = new Float64Array(segCount + 1);
    for (let k = 0; k <= segCount; k++) {
      normTimes[k] = (rawTimes[k] / totalRaw) * totalSec;
    }

    const progressAtTime = (t) => {
      if (t <= 0) return 0;
      if (t >= totalSec) return 1;
      let lo = 0;
      let hi = segCount;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (normTimes[mid] <= t) lo = mid;
        else hi = mid;
      }
      const t0 = normTimes[lo];
      const t1 = normTimes[hi];
      const alpha = t1 > t0 + 1e-8 ? clamp((t - t0) / (t1 - t0), 0, 1) : 0;
      return clamp((lo + alpha) * dp, 0, 1);
    };

    const timeAtProgress = (p) => {
      if (p <= 0) return 0;
      if (p >= 1) return totalSec;
      const idxF = p * segCount;
      const lo = Math.min(segCount - 1, Math.max(0, Math.floor(idxF)));
      const alpha = idxF - lo;
      return lerp(normTimes[lo], normTimes[lo + 1], alpha);
    };

    const samples = [];
    const maxSteps = clamp(Math.round(courseSpan / 4.5), 220, 420);
    const refDt = totalSec / maxSteps;

    for (let step = 0; step <= maxSteps; step++) {
      const t = step === maxSteps ? totalSec : Math.min(totalSec, step * refDt);
      const p01 = progressAtTime(t);
      const z = startZ + courseSpan * p01;
      const p = getPointAtZ(z);
      const pPrev = getPointAtZ(Math.max(startZ, z - dzEps));
      const pNext = getPointAtZ(Math.min(finishZ, z + dzEps));
      const dx = pNext.x - pPrev.x;
      const dy = pNext.y - pPrev.y;
      const dz = Math.max(1e-4, pNext.z - pPrev.z);
      // Bike uses rotation.set(-pitch, yaw, -roll, 'YXZ') with +Z forward.
      // Downhill (dy < 0) needs rotation.x > 0 -> pitch < 0.
      const pitch = Math.atan2(dy, Math.hypot(dx, dz));
      const roll = clamp(p.bankAngle * 0.65, -0.3, 0.3);
      const bankMag = Math.abs(p.bankAngle);
      const fork = round2(clamp(0.12 + bankMag * 0.25 + 0.04 * Math.sin(p01 * 37), 0.05, 0.45));
      const rear = round2(clamp(0.12 + bankMag * 0.22 + 0.03 * Math.cos(p01 * 31), 0.05, 0.42));

      let speedMs = 0;
      if (step > 0) {
        const prev = samples[step - 1];
        const segDt = t - prev[0];
        if (segDt > 1e-4) {
          speedMs = clamp(Math.hypot(p.x - prev[1], p.y - prev[2], p.z - prev[3]) / segDt, 0, 35);
        }
      }

      samples.push([
        round3(t),
        round2(p.x),
        round2(p.y),
        round2(p.z),
        round3(p.yaw),
        round3(pitch),
        round3(roll),
        0,
        fork,
        rear,
        round2(speedMs),
      ]);
    }

    // Ensure final sample reaches exact finishZ and totalSec
    if (samples.length > 0 && samples[samples.length - 1][0] < totalSec && samples.length < MAX_SAMPLES) {
      const pf = getPointAtZ(finishZ);
      const prev = samples[samples.length - 1];
      const segDt = totalSec - prev[0];
      const speedMs = segDt > 1e-4
        ? clamp(Math.hypot(pf.x - prev[1], pf.y - prev[2], finishZ - prev[3]) / segDt, 0, 35)
        : prev[10];
      samples.push([
        round3(totalSec),
        round2(pf.x),
        round2(pf.y),
        round2(finishZ),
        round3(pf.yaw),
        prev[5],
        prev[6],
        0,
        prev[8],
        prev[9],
        round2(speedMs),
      ]);
    }

    // Compute exact reference sector split times directly from normalized pacing table
    const refSplits = this._checkpoints.map((cpZ) => {
      if (cpZ <= startZ) return 0;
      if (cpZ >= finishZ) return totalSec;
      const targetP = (cpZ - startZ) / courseSpan;
      return round3(timeAtProgress(targetP));
    });

    this._pbSamples = samples;
    this._pbTimeSec = totalSec;
    this._pbSplits = refSplits;
    this._isReferenceGhost = true;
  }

  // ═══════════════════════════════════════════════════════════════
  //  HOLOGRAPHIC GHOST BIKE (+Z Forward matching DownhillBikeAssembly.js)
  //  Volumetric 3D DH bike + tucked rider with custom Fresnel ShaderMaterial
  // ═══════════════════════════════════════════════════════════════
  _buildGhostMesh() {
    const THREE = this.THREE;
    if (!THREE || !this.scene || typeof THREE.Group !== 'function') return;

    const group = new THREE.Group();
    group.name = 'GhostBikeHologram';
    group.visible = false; // Hidden when no ghost exists, disabled, or during menu
    group.rotation.order = 'YXZ';

    const bodyGroup = new THREE.Group();
    bodyGroup.name = 'GhostBikeBody';
    bodyGroup.rotation.order = 'YXZ';
    group.add(bodyGroup);

    const activeColor = this._isReferenceGhost ? this._referenceColor : this._ghostColor;

    // Custom lightweight Fresnel hologram ShaderMaterial (AdditiveBlending avoids dark double-alpha limb blotching)
    let mat = null;
    if (typeof THREE.ShaderMaterial === 'function' && typeof THREE.Color === 'function') {
      mat = (isNodeRendererActive() && createGhostHologramTSL({ color: activeColor, opacity: this._ghostOpacity })) || new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(activeColor) },
          uTime: { value: 0.0 },
          uOpacity: { value: this._ghostOpacity },
        },
        vertexShader: /* glsl */ `
          varying vec3 vNormal;
          varying vec3 vViewDir;
          varying vec3 vWorldPos;

          void main() {
            vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
            vViewDir = -mvPosition.xyz;
            vNormal = normalize(normalMatrix * normal);
            vec4 worldPos = modelMatrix * vec4(position, 1.0);
            vWorldPos = worldPos.xyz;
            gl_Position = projectionMatrix * mvPosition;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform float uTime;
          uniform float uOpacity;

          varying vec3 vNormal;
          varying vec3 vViewDir;
          varying vec3 vWorldPos;

          void main() {
            float camDist = length(cameraPosition - vWorldPos);
            float nearFade = smoothstep(2.6, 5.4, camDist);

            vec3 n = normalize(vNormal);
            float ndotv = abs(dot(n, normalize(vViewDir)));
            float fresnel = pow(1.0 - clamp(ndotv, 0.0, 1.0), 1.85);

            float coreAlpha = 0.08;
            float rimAlpha = 0.92;
            float alpha = mix(coreAlpha, rimAlpha, fresnel);

            // Gentle vertical scanline shimmer + subtle breathing pulse
            float scan = 0.88 + 0.12 * sin(vWorldPos.y * 34.0 - uTime * 4.2);
            float band = 0.95 + 0.05 * sin(vWorldPos.y * 4.5 - uTime * 1.8);
            float finalAlpha = clamp(alpha * scan * band * uOpacity * nearFade, 0.0, 1.0);

            // Rich cyan-rose Fresnel edge rim so the hologram reads cleanly against golden-hour, dawn, and dusk
            vec3 edgeAccent = mix(vec3(0.22, 0.92, 1.0), vec3(1.0, 0.30, 0.62), smoothstep(-0.2, 0.8, n.y));
            vec3 col = mix(uColor * 0.78, mix(uColor * 1.18, edgeAccent, 0.48), fresnel);
            gl_FragColor = vec4(col, finalAlpha);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
      });
      this._shaderMaterial = mat;
      this._materials.push(mat);
      this._materialBaseOpacities.push(this._ghostOpacity);
    } else if (typeof THREE.MeshBasicMaterial === 'function') {
      // Minimal headless/mock fallback
      mat = new THREE.MeshBasicMaterial({
        color: activeColor,
        transparent: true,
        opacity: this._ghostOpacity,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
      });
      this._materials.push(mat);
      this._materialBaseOpacities.push(this._ghostOpacity);
    }

    if (!mat || typeof THREE.Mesh !== 'function') {
      this._ghostBodyGroup = bodyGroup;
      this._ghostGroup = group;
      this.scene.add(group);
      return;
    }

    const canOrientTube = typeof THREE.CylinderGeometry === 'function' && typeof THREE.Vector3 === 'function';
    const vStart = canOrientTube ? new THREE.Vector3() : null;
    const vEnd = canOrientTube ? new THREE.Vector3() : null;
    const vDir = canOrientTube ? new THREE.Vector3() : null;
    const vMid = canOrientTube ? new THREE.Vector3() : null;
    const upAxis = canOrientTube ? new THREE.Vector3(0, 1, 0) : null;

    const addTube = (parent, x1, y1, z1, x2, y2, z2, rTop, rBot, segs, name) => {
      if (!canOrientTube) return null;
      vStart.set(x1, y1, z1);
      vEnd.set(x2, y2, z2);
      vDir.subVectors(vEnd, vStart);
      const len = vDir.length();
      if (len < 1e-4) return null;
      vMid.addVectors(vStart, vEnd).multiplyScalar(0.5);
      const geo = new THREE.CylinderGeometry(rTop, rBot, len, segs);
      this._geometries.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      if (name) mesh.name = name;
      mesh.position.copy(vMid);
      if (mesh.quaternion && typeof mesh.quaternion.setFromUnitVectors === 'function') {
        mesh.quaternion.setFromUnitVectors(upAxis, vDir.normalize());
      }
      parent.add(mesh);
      return mesh;
    };

    // 1. Spinning 29" DH wheels: slim Torus tire + hub + 8 thin radial spoke cylinders
    if (typeof THREE.TorusGeometry === 'function') {
      const tireGeo = new THREE.TorusGeometry(WHEEL_RADIUS_M, 0.034, 10, 24);
      this._geometries.push(tireGeo);

      let hubGeo = null;
      if (typeof THREE.CylinderGeometry === 'function') {
        hubGeo = new THREE.CylinderGeometry(0.056, 0.056, 0.14, 10);
        this._geometries.push(hubGeo);
      }

      let spokeGeo = null;
      const spokeInnerR = 0.045;
      const spokeOuterR = WHEEL_RADIUS_M - 0.025;
      const spokeLen = spokeOuterR - spokeInnerR;
      const spokeMidR = 0.5 * (spokeInnerR + spokeOuterR);
      if (typeof THREE.CylinderGeometry === 'function') {
        spokeGeo = new THREE.CylinderGeometry(0.0045, 0.0045, spokeLen, 6);
        this._geometries.push(spokeGeo);
      }

      const buildWheel = (name, zPos) => {
        const mount = new THREE.Group();
        mount.name = name + 'Mount';
        mount.position.set(0, WHEEL_RADIUS_M, zPos);
        mount.rotation.y = Math.PI / 2;

        const spinGroup = new THREE.Group();
        spinGroup.name = name;

        const tire = new THREE.Mesh(tireGeo, mat);
        spinGroup.add(tire);

        if (hubGeo) {
          const hub = new THREE.Mesh(hubGeo, mat);
          hub.rotation.x = Math.PI / 2;
          spinGroup.add(hub);
        }

        if (spokeGeo) {
          for (let s = 0; s < 8; s++) {
            const angle = (s / 8) * Math.PI * 2;
            const spoke = new THREE.Mesh(spokeGeo, mat);
            spoke.position.set(Math.cos(angle) * spokeMidR, Math.sin(angle) * spokeMidR, 0);
            spoke.rotation.z = angle - Math.PI / 2;
            spinGroup.add(spoke);
          }
        }

        mount.add(spinGroup);
        group.add(mount);
        return { mount, spinGroup };
      };

      const frontWheel = buildWheel('GhostFrontWheel', 0.62);
      this._frontWheelMount = frontWheel.mount;
      this._frontWheelSpin = frontWheel.spinGroup;
      const rearWheel = buildWheel('GhostRearWheel', -0.62);
      this._rearWheelSpin = rearWheel.spinGroup;
    }

    // 2. Volumetric DH Bike Frame (main triangle, rear stays, twin fork, 0.80m handlebar, saddle)
    addTube(bodyGroup, 0, 0.88, -0.18, 0, 1.00, 0.34, 0.030, 0.026, 8, 'GhostTopTube');
    addTube(bodyGroup, 0, 0.39, -0.06, 0, 0.87, 0.32, 0.038, 0.034, 8, 'GhostDownTube');
    addTube(bodyGroup, 0, 0.39, -0.06, 0, 0.92, -0.19, 0.028, 0.026, 8, 'GhostSeatTube');
    addTube(bodyGroup, 0, 0.36, -0.62, 0, 0.39, -0.06, 0.028, 0.024, 6, 'GhostChainstay');
    addTube(bodyGroup, 0, 0.36, -0.62, 0, 0.86, -0.18, 0.024, 0.022, 6, 'GhostSeatstay');
    // +X = Left, -X = Right (matching DownhillBikeAssembly.js)
    const forkGroup = new THREE.Group();
    forkGroup.name = 'GhostForkGroup';
    forkGroup.position.set(0, 0.99, 0.36);
    if (canOrientTube && forkGroup.quaternion && typeof forkGroup.quaternion.setFromUnitVectors === 'function') {
      const forkRakeAxis = new THREE.Vector3(0, 0.36 - 0.99, 0.62 - 0.36).normalize();
      forkGroup.quaternion.setFromUnitVectors(upAxis, forkRakeAxis);
    }
    const forkLen = Math.hypot(0.36 - 0.99, 0.62 - 0.36);
    this._forkL = addTube(forkGroup, 0.085, 0, 0, 0.075, forkLen, 0, 0.026, 0.022, 8, 'GhostForkL');
    this._forkR = addTube(forkGroup, -0.085, 0, 0, -0.075, forkLen, 0, 0.026, 0.022, 8, 'GhostForkR');
    bodyGroup.add(forkGroup);
    this._forkGroup = forkGroup;
    addTube(bodyGroup, -0.40, 1.07, 0.34, 0.40, 1.07, 0.34, 0.020, 0.020, 8, 'GhostHandlebar');

    if (typeof THREE.BoxGeometry === 'function') {
      const saddleGeo = new THREE.BoxGeometry(0.13, 0.048, 0.27);
      this._geometries.push(saddleGeo);
      const saddle = new THREE.Mesh(saddleGeo, mat);
      saddle.name = 'GhostSaddle';
      saddle.position.set(0, 0.95, -0.22);
      saddle.rotation.x = 0.08;
      bodyGroup.add(saddle);
    }

    // 3. Sculpted athletic DH Rider silhouette (tapered jersey, shoulders, hydration pack,
    //    angled full-face DH helmet w/ chin-bar & visor, bent attack-stance arms & legs)
    const addMesh = (parent, geo, x, y, z, rx, ry, rz, sx, sy, sz, name) => {
      if (!geo) return null;
      this._geometries.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      if (name) mesh.name = name;
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      mesh.scale.set(sx, sy, sz);
      parent.add(mesh);
      return mesh;
    };

    const hasBox = typeof THREE.BoxGeometry === 'function';
    const hasCyl = typeof THREE.CylinderGeometry === 'function';
    const hasCone = typeof THREE.ConeGeometry === 'function';

    if (hasCyl) {
      // Pelvis / enduro shorts base
      addMesh(
        bodyGroup,
        new THREE.CylinderGeometry(0.122, 0.140, 0.15, 8),
        0, 1.04, -0.155, 0.56, 0, 0, 1.08, 1.0, 0.72,
        'GhostRiderHips'
      );
      // Tapered athletic V-shape DH jersey torso (narrow waist -> broad chest/back)
      addMesh(
        bodyGroup,
        new THREE.CylinderGeometry(0.168, 0.116, 0.37, 8),
        0, 1.24, -0.005, 0.78, 0, 0, 1.18, 1.0, 0.64,
        'GhostRiderTorso'
      );
      // Broad athletic shoulder yoke / chest guard line
      addMesh(
        bodyGroup,
        new THREE.CylinderGeometry(0.066, 0.066, 0.42, 8),
        0, 1.37, 0.115, 0.25, 0, Math.PI / 2, 1.0, 1.0, 0.90,
        'GhostRiderShoulders'
      );
      // Neck / spine collar tucking cleanly into helmet
      addMesh(
        bodyGroup,
        new THREE.CylinderGeometry(0.054, 0.070, 0.10, 8),
        0, 1.415, 0.165, 0.55, 0, 0, 1.0, 1.0, 1.0,
        'GhostRiderNeck'
      );
    }

    if (hasBox) {
      // Compact enduro hydration pack on upper back (breaks up chase-cam silhouette)
      addMesh(
        bodyGroup,
        new THREE.BoxGeometry(0.165, 0.255, 0.082),
        0, 1.315, -0.072, 0.78, 0, 0, 1.0, 1.0, 1.0,
        'GhostRiderPack'
      );
    }

    // Angled full-face DH helmet assembly
    const helmetGroup = new THREE.Group();
    helmetGroup.name = 'GhostRiderHelmetGroup';
    helmetGroup.position.set(0, 1.48, 0.24);
    helmetGroup.rotation.set(0.20, 0, 0);
    bodyGroup.add(helmetGroup);

    if (hasCyl) {
      // Aerodynamic outer shell
      addMesh(
        helmetGroup,
        new THREE.CylinderGeometry(0.094, 0.110, 0.175, 10),
        0, 0.02, -0.01, 0.18, 0, 0, 0.95, 1.0, 1.22,
        'GhostRiderHelmetShell'
      );
    }
    if (hasCone) {
      // Swept rear aero spoiler tail
      addMesh(
        helmetGroup,
        new THREE.ConeGeometry(0.086, 0.155, 6),
        0, 0.028, -0.14, -Math.PI / 2 - 0.18, 0, 0, 1.0, 1.0, 0.56,
        'GhostRiderHelmetTail'
      );
    }
    if (hasBox) {
      // Forward-swept DH chin-bar
      addMesh(
        helmetGroup,
        new THREE.BoxGeometry(0.142, 0.066, 0.135),
        0, -0.052, 0.105, 0.22, 0, 0, 1.0, 1.0, 1.0,
        'GhostRiderChinBar'
      );
      // Angled sun visor / peak
      addMesh(
        helmetGroup,
        new THREE.BoxGeometry(0.185, 0.014, 0.118),
        0, 0.088, 0.118, 0.14, 0, 0, 1.0, 1.0, 1.0,
        'GhostRiderVisor'
      );
      // Goggle frame ridge
      addMesh(
        helmetGroup,
        new THREE.BoxGeometry(0.152, 0.044, 0.030),
        0, 0.016, 0.125, 0.10, 0, 0, 1.0, 1.0, 1.0,
        'GhostRiderGoggles'
      );
    }

    // Arms reaching aggressively to wide 0.80m bars (+X = Left, -X = Right matching DownhillBikeAssembly.js)
    addTube(bodyGroup, 0.195, 1.37, 0.115, 0.335, 1.24, 0.195, 0.050, 0.041, 8, 'GhostUpperArmL');
    addTube(bodyGroup, 0.335, 1.24, 0.195, 0.365, 1.075, 0.34, 0.040, 0.027, 8, 'GhostForearmL');
    addTube(bodyGroup, -0.195, 1.37, 0.115, -0.335, 1.24, 0.195, 0.050, 0.041, 8, 'GhostUpperArmR');
    addTube(bodyGroup, -0.335, 1.24, 0.195, -0.365, 1.075, 0.34, 0.040, 0.027, 8, 'GhostForearmR');

    // Legs in DH attack stance (+X = Left, -X = Right)
    addTube(bodyGroup, 0.125, 1.03, -0.15, 0.175, 0.74, 0.05, 0.072, 0.052, 8, 'GhostThighL');
    addTube(bodyGroup, 0.175, 0.74, 0.05, 0.145, 0.41, -0.075, 0.049, 0.032, 8, 'GhostShinL');
    addTube(bodyGroup, -0.125, 1.03, -0.15, -0.175, 0.74, 0.05, 0.072, 0.052, 8, 'GhostThighR');
    addTube(bodyGroup, -0.175, 0.74, 0.05, -0.145, 0.41, -0.075, 0.049, 0.032, 8, 'GhostShinR');

    if (hasBox) {
      // Gloves on grips
      addMesh(bodyGroup, new THREE.BoxGeometry(0.056, 0.042, 0.060), 0.365, 1.07, 0.34, 0, 0, 0, 1, 1, 1, 'GhostGloveL');
      addMesh(bodyGroup, new THREE.BoxGeometry(0.056, 0.042, 0.060), -0.365, 1.07, 0.34, 0, 0, 0, 1, 1, 1, 'GhostGloveR');
      // Sculpted DH knee pads
      addMesh(bodyGroup, new THREE.BoxGeometry(0.092, 0.092, 0.076), 0.175, 0.74, 0.072, 0.35, 0, 0, 1, 1, 1, 'GhostKneePadL');
      addMesh(bodyGroup, new THREE.BoxGeometry(0.092, 0.092, 0.076), -0.175, 0.74, 0.072, 0.35, 0, 0, 1, 1, 1, 'GhostKneePadR');
      // MTB shoes / boots on pedals
      addMesh(bodyGroup, new THREE.BoxGeometry(0.086, 0.056, 0.21), 0.145, 0.40, -0.03, -0.12, 0, 0, 1, 1, 1, 'GhostBootL');
      addMesh(bodyGroup, new THREE.BoxGeometry(0.086, 0.056, 0.21), -0.145, 0.40, -0.03, -0.12, 0, 0, 1, 1, 1, 'GhostBootR');
    }

    // Merge ~53 single-material hologram meshes into 4 merged meshes (1 per moving group)
    if (typeof THREE.Matrix4 === 'function' && typeof THREE.BufferAttribute === 'function') {
      const mergeGroups = [
        [this._frontWheelSpin, { recursive: true }],
        [this._rearWheelSpin, { recursive: true }],
        [this._forkGroup, { recursive: true }],
        [bodyGroup, { recursive: true, exclude: [this._forkGroup].filter(Boolean) }],
      ];
      for (const [target, opts] of mergeGroups) {
        if (!target) continue;
        const beforeGeos = new Set(this._geometries);
        const res = mergeStaticMeshesInGroup(target, opts);
        if (res.mergedMeshes > 0) {
          target.traverse((obj) => {
            if (obj.isMesh && obj.geometry && !beforeGeos.has(obj.geometry)) {
              this._geometries.push(obj.geometry);
              beforeGeos.add(obj.geometry);
            }
          });
        }
      }
      // Fork legs were merged into a single mesh inside _forkGroup
      this._forkL = null;
      this._forkR = null;
    }

    this._ghostBodyGroup = bodyGroup;
    this._ghostGroup = group;
    this.scene.add(group);
  }

  _applyGhostColorAndOpacity(alphaMultiplier) {
    const activeColor = this._isReferenceGhost ? this._referenceColor : this._ghostColor;
    const mult = clamp(alphaMultiplier, 0, 1);
    this._appliedAlpha = mult;
    for (let i = 0; i < this._materials.length; i++) {
      const mat = this._materials[i];
      if (!mat) continue;
      if (mat.uniforms) {
        if (mat.uniforms.uColor && mat.uniforms.uColor.value && typeof mat.uniforms.uColor.value.setHex === 'function') {
          mat.uniforms.uColor.value.setHex(activeColor);
        }
        if (mat.uniforms.uOpacity) {
          mat.uniforms.uOpacity.value = this._materialBaseOpacities[i] * mult;
        }
      } else {
        if (mat.color && typeof mat.color.setHex === 'function') {
          mat.color.setHex(activeColor);
        } else if (mat.color !== undefined) {
          mat.color = activeColor;
        }
        mat.opacity = this._materialBaseOpacities[i] * mult;
      }
    }
  }

  /**
   * Enables or disables ghost mesh visibility live without interrupting run recording.
   * @param {boolean} enabled
   */
  setVisible(enabled) {
    this._userEnabled = Boolean(enabled);
    if (!this._userEnabled && this._ghostGroup) {
      this._ghostGroup.visible = false;
    }
  }

  // ═══════════════════════════════════════════════════════════════
  //  RUN LIFECYCLE
  // ═══════════════════════════════════════════════════════════════
  /**
   * Resets recording buffer & checkpoint split tracker for a fresh run.
   */
  startRun() {
    this._runActive = true;
    this._fadingOut = false;
    this._fadeAlpha = 1.0;
    this._wheelSpinAngle = 0;
    this._runSamples = [];
    this._runSplits = new Array(this._checkpoints.length).fill(null);
    this._nextCheckpointIdx = 0;
    this._lastSampleTime = -Infinity;
    this._cursor = 0;
    this._lastRawValid = false;
    this._updateResult.splitEvent = null;

    this._applyGhostColorAndOpacity(1.0);
    if (this._ghostGroup) {
      // Remain hidden until first update positions it properly
      this._ghostGroup.visible = false;
    }
  }

  /**
   * Stops active playback & recording, hides the ghost mesh immediately,
   * and clears active recording buffers so returning to menu never leaves
   * a frozen ghost hanging on the trail.
   */
  stopRun() {
    this._runActive = false;
    this._fadingOut = false;
    this._fadeAlpha = 1.0;
    this._wheelSpinAngle = 0;
    this._runSamples = [];
    this._runSplits = new Array(this._checkpoints.length).fill(null);
    this._nextCheckpointIdx = 0;
    this._lastSampleTime = -Infinity;
    this._cursor = 0;
    this._lastRawValid = false;
    this._updateResult.splitEvent = null;

    if (this._ghostGroup) {
      this._ghostGroup.visible = false;
    }
  }

  /**
   * Alias for stopRun().
   */
  reset() {
    this.stopRun();
  }

  /**
   * Records current run telemetry, updates PB/reference ghost pose, and detects sector splits.
   * Reuses a pre-allocated result object to avoid per-frame GC allocation.
   *
   * @param {number} dt Delta time in seconds
   * @param {object} state Bike physics/run snapshot
   * @returns {{ splitEvent: { sectorIndex: number, timeSec: number, deltaSec: number | null } | null }}
   */
  update(dt, state) {
    const result = this._updateResult;
    result.splitEvent = null;
    if (this._disposed || !state) return result;

    const safeDt = typeof dt === 'number' && Number.isFinite(dt) && dt > 0 ? dt : 0;
    const elapsedSec = typeof state.elapsedSec === 'number' && Number.isFinite(state.elapsedSec)
      ? state.elapsedSec
      : 0;
    const x = typeof state.x === 'number'
      ? state.x
      : state.position && typeof state.position.x === 'number'
        ? state.position.x
        : 0;
    const y = typeof state.y === 'number'
      ? state.y
      : state.position && typeof state.position.y === 'number'
        ? state.position.y
        : 0;
    const z = typeof state.z === 'number'
      ? state.z
      : state.position && typeof state.position.z === 'number'
        ? state.position.z
        : 0;
    const yaw = typeof state.yaw === 'number' && Number.isFinite(state.yaw) ? state.yaw : 0;
    const pitch = typeof state.pitch === 'number' && Number.isFinite(state.pitch) ? state.pitch : 0;
    const roll = typeof state.roll === 'number' && Number.isFinite(state.roll) ? state.roll : 0;
    const whip = typeof state.airWhipAngle === 'number' && Number.isFinite(state.airWhipAngle)
      ? state.airWhipAngle
      : (typeof state.whip === 'number' && Number.isFinite(state.whip) ? state.whip : 0);
    const fork = typeof state.forkCompression === 'number' && Number.isFinite(state.forkCompression)
      ? clamp(state.forkCompression, 0, 1)
      : (typeof state.fork === 'number' && Number.isFinite(state.fork) ? clamp(state.fork, 0, 1) : 0.12);
    const rear = typeof state.rearCompression === 'number' && Number.isFinite(state.rearCompression)
      ? clamp(state.rearCompression, 0, 1)
      : (typeof state.rear === 'number' && Number.isFinite(state.rear) ? clamp(state.rear, 0, 1) : 0.12);
    const speed = readStateSpeedMs(state);

    // 1. Track latest raw physics state (scalars only, zero GC) & record at 25 Hz
    if (this._runActive && elapsedSec >= 0) {
      this._lastRawValid = true;
      this._lastRawT = elapsedSec;
      this._lastRawX = x;
      this._lastRawY = y;
      this._lastRawZ = z;
      this._lastRawYaw = yaw;
      this._lastRawPitch = pitch;
      this._lastRawRoll = roll;
      this._lastRawWhip = whip;
      this._lastRawFork = fork;
      this._lastRawRear = rear;
      this._lastRawSpeed = speed;

      if (
        this._runSamples.length < MAX_SAMPLES &&
        elapsedSec - this._lastSampleTime >= this._sampleInterval - 1e-6
      ) {
        this._runSamples.push([
          round3(elapsedSec),
          round2(x),
          round2(y),
          round2(z),
          round3(yaw),
          round3(pitch),
          round3(roll),
          round3(whip),
          round2(fork),
          round2(rear),
          round2(speed),
        ]);
        this._lastSampleTime = elapsedSec;
      }

      // 2. Detect crossing checkpoints directly against state.z (zero offset, no Math.abs)
      if (this._nextCheckpointIdx < this._checkpoints.length) {
        const cpZ = this._checkpoints[this._nextCheckpointIdx];
        if (z >= cpZ) {
          const sectorIndex = this._nextCheckpointIdx;
          const timeSec = elapsedSec;
          this._runSplits[sectorIndex] = timeSec;
          this._nextCheckpointIdx += 1;

          const pbSplit =
            this._pbSplits && typeof this._pbSplits[sectorIndex] === 'number'
              ? this._pbSplits[sectorIndex]
              : null;
          const deltaSec = pbSplit !== null ? timeSec - pbSplit : null;

          const ev = this._splitEventObj;
          ev.sectorIndex = sectorIndex;
          ev.timeSec = timeSec;
          ev.deltaSec = deltaSec;
          result.splitEvent = ev;
        }
      }
    }

    // 3. Advance hologram shimmer uniform (zero GC)
    this._holoTime = (this._holoTime + safeDt) % 3600;
    if (this._shaderMaterial && this._shaderMaterial.uniforms && this._shaderMaterial.uniforms.uTime) {
      this._shaderMaterial.uniforms.uTime.value = this._holoTime;
    }

    // 4. Interpolate holographic PB / Reference ghost bike pose with proximity fade
    this._updateGhostPose(elapsedSec, safeDt, x, y, z);

    return result;
  }

  _computeProximityAlpha(gx, gy, gz, px, py, pz) {
    if (
      typeof px !== 'number' || !Number.isFinite(px) ||
      typeof py !== 'number' || !Number.isFinite(py) ||
      typeof pz !== 'number' || !Number.isFinite(pz)
    ) {
      return 1.0;
    }
    const dist = Math.hypot(gx - px, gy - py, gz - pz);
    if (dist <= PROXIMITY_FADE_END_M) return 0.0;
    if (dist >= PROXIMITY_FADE_START_M) return 1.0;
    const t = (dist - PROXIMITY_FADE_END_M) / (PROXIMITY_FADE_START_M - PROXIMITY_FADE_END_M);
    // Smoothstep for silky fade-in / fade-out without abrupt edge
    return t * t * (3 - 2 * t);
  }

  _applyGhostArticulation(whip, fork, rear, speedMs, dt) {
    const fComp = clamp(fork, 0, 1);
    const rComp = clamp(rear, 0, 1);

    if (this._ghostBodyGroup) {
      const avgComp = 0.5 * (fComp + rComp);
      const squatY = -avgComp * 0.14;
      const divePitch = (fComp - rComp) * 0.08;
      this._ghostBodyGroup.position.y = squatY;
      this._ghostBodyGroup.rotation.set(divePitch, whip * 0.75, -whip * 0.25);
    }

    // Smooth fork stanchion compression (anchored at upper crown y=0.99, z=0.36; zero allocations)
    if (this._forkGroup) {
      this._forkGroup.scale.y = 1.0 - fComp * 0.24;
    } else if (this._forkL || this._forkR) {
      const forkScaleY = 1.0 - fComp * 0.24;
      const forkLen = Math.hypot(0.36 - 0.99, 0.62 - 0.36);
      const forkMidY = 0.5 * forkScaleY * forkLen;
      if (this._forkL) {
        this._forkL.position.y = forkMidY;
        this._forkL.scale.y = forkScaleY;
      }
      if (this._forkR) {
        this._forkR.position.y = forkMidY;
        this._forkR.scale.y = forkScaleY;
      }
    }

    // Slight front axle tuck along fork rake during compression
    if (this._frontWheelMount) {
      const forkTravel = fComp * 0.16;
      this._frontWheelMount.position.y = WHEEL_RADIUS_M + forkTravel * 0.25;
      this._frontWheelMount.position.z = 0.62 - forkTravel * 0.38;
    }

    if (dt > 0 && (this._frontWheelSpin || this._rearWheelSpin)) {
      const omega = speedMs / WHEEL_RADIUS_M;
      this._wheelSpinAngle = (this._wheelSpinAngle + omega * dt) % (Math.PI * 2);
      if (this._frontWheelSpin) this._frontWheelSpin.rotation.z = -this._wheelSpinAngle;
      if (this._rearWheelSpin) this._rearWheelSpin.rotation.z = -this._wheelSpinAngle;
    }
  }

  _updateGhostPose(elapsedSec, dt = 0, playerX = NaN, playerY = NaN, playerZ = NaN) {
    if (!this._ghostGroup) return;

    if (!this._userEnabled) {
      this._ghostGroup.visible = false;
      return;
    }

    const samples = this._pbSamples;
    if (!samples || samples.length < 2 || elapsedSec < 0) {
      this._ghostGroup.visible = false;
      return;
    }

    // If run already finished via finishRun(), smoothly fade out instead of popping off
    if (!this._runActive) {
      if (this._fadingOut && this._ghostGroup.visible) {
        this._fadeAlpha = Math.max(0, this._fadeAlpha - dt / GHOST_FADE_DURATION_SEC);
        const pos = this._ghostGroup.position;
        const proxAlpha = this._computeProximityAlpha(pos.x, pos.y, pos.z, playerX, playerY, playerZ);
        this._applyGhostColorAndOpacity(this._fadeAlpha * proxAlpha);
        if (this._fadeAlpha <= 0.001) {
          this._ghostGroup.visible = false;
          this._fadingOut = false;
        }
      } else {
        this._ghostGroup.visible = false;
      }
      return;
    }

    const lastIdx = samples.length - 1;
    const endTime = samples[lastIdx][0];
    if (elapsedSec > endTime) {
      // Smoothly fade ghost out at the finish line instead of popping off
      const overTime = elapsedSec - endTime;
      const fadeAlpha = Math.max(0, 1 - overTime / GHOST_FADE_DURATION_SEC);
      this._fadeAlpha = fadeAlpha;
      const last = samples[lastIdx];
      const gx = last[1];
      const gy = last[2];
      const gz = last[3];
      const proxAlpha = this._computeProximityAlpha(gx, gy, gz, playerX, playerY, playerZ);
      const finalAlpha = fadeAlpha * proxAlpha;
      this._applyGhostColorAndOpacity(finalAlpha);
      if (fadeAlpha <= 0.001 || finalAlpha <= 0.001) {
        this._ghostGroup.visible = false;
        return;
      }
      this._ghostGroup.position.set(gx, gy, gz);
      this._ghostGroup.rotation.order = 'YXZ';
      this._ghostGroup.rotation.set(-last[5], last[4], -last[6]);
      this._applyGhostArticulation(
        last.length >= 8 ? last[7] : 0,
        last.length >= 9 ? last[8] : 0.12,
        last.length >= 10 ? last[9] : 0.12,
        last.length >= 11 ? last[10] : 0,
        dt
      );
      this._ghostGroup.visible = true;
      return;
    }

    // Restore full base fade alpha during active playback
    this._fadeAlpha = 1.0;

    // Advance/rewind playback cursor
    let i = Math.min(this._cursor, lastIdx - 1);
    if (i < 0) i = 0;
    while (i < lastIdx - 1 && samples[i + 1][0] < elapsedSec) {
      i++;
    }
    while (i > 0 && samples[i][0] > elapsedSec) {
      i--;
    }
    this._cursor = i;

    const s0 = samples[i];
    const s1 = samples[i + 1];
    const hasPrev = i > 0;
    const hasNext = i + 2 <= lastIdx;
    const sM1 = hasPrev ? samples[i - 1] : s0;
    const sP1 = hasNext ? samples[i + 2] : s1;
    const span = s1[0] - s0[0];
    const alpha = span > 1e-6 ? clamp((elapsedSec - s0[0]) / span, 0, 1) : 0;

    // Non-uniform Catmull-Rom / cubic Hermite interpolation for smooth jump arcs
    const gx = hermiteCatmullRom(sM1, s0, s1, sP1, 1, alpha, hasPrev, hasNext);
    const gy = hermiteCatmullRom(sM1, s0, s1, sP1, 2, alpha, hasPrev, hasNext);
    const gz = hermiteCatmullRom(sM1, s0, s1, sP1, 3, alpha, hasPrev, hasNext);

    this._ghostGroup.position.set(gx, gy, gz);
    // Match main.js / DownhillBikeAssembly.js orientation 100%:
    // rotation.order = 'YXZ', rotation.set(-pitch, yaw, -roll)
    this._ghostGroup.rotation.order = 'YXZ';
    this._ghostGroup.rotation.set(
      -lerpAngle(s0[5], s1[5], alpha),
      lerpAngle(s0[4], s1[4], alpha),
      -lerpAngle(s0[6], s1[6], alpha)
    );

    const whip = lerp(s0.length >= 8 ? s0[7] : 0, s1.length >= 8 ? s1[7] : 0, alpha);
    const fork = lerp(s0.length >= 9 ? s0[8] : 0.12, s1.length >= 9 ? s1[8] : 0.12, alpha);
    const rear = lerp(s0.length >= 10 ? s0[9] : 0.12, s1.length >= 10 ? s1[9] : 0.12, alpha);
    const speedMs = lerp(s0.length >= 11 ? s0[10] : 0, s1.length >= 11 ? s1[10] : 0, alpha);

    this._applyGhostArticulation(whip, fork, rear, speedMs, dt);

    const proxAlpha = this._computeProximityAlpha(gx, gy, gz, playerX, playerY, playerZ);
    const finalAlpha = this._fadeAlpha * proxAlpha;
    if (Math.abs(finalAlpha - this._appliedAlpha) > 0.002) {
      this._applyGhostColorAndOpacity(finalAlpha);
    }
    this._ghostGroup.visible = finalAlpha > 0.001;
  }

  /**
   * Returns a localized label identifying the active ghost.
   * @returns {string}
   */
  getGhostLabel() {
    if (this._pbSamples.length < 2) return '';
    if (this._isReferenceGhost) {
      return `ЭТАЛОН ${this._referencePaceSec.toFixed(1)} С`;
    }
    return 'ВАШ РЕКОРД';
  }

  /**
   * Alias for finishRun(finishTimeSec, finalState).
   */
  recordFinish(finishTimeSec, finalState = null) {
    return this.finishRun(finishTimeSec, finalState);
  }

  /**
   * Finishes the current run:
   * - Records exact finishSample using finalState (or latest raw physics state from update()).
   * - Saves and activates the player's PB ghost immediately whenever they set/beat their PB,
   *   even if slower than the 52.0s reference pace (no 52s lockout!).
   * - Falls back to the 52.0s reference ghost only when no player PB exists yet.
   * - Returns per-sector splits ([s1, s2, s3] times & deltas vs. active ghost).
   *
   * @param {number} finishTimeSec
   * @param {object | null} [finalState=null] Optional exact finish-line physics state
   * @returns {{
   *   isNewPB: boolean,
   *   pbTimeSec: number | null,
   *   prevPbTimeSec: number | null,
   *   ghostTimeSec: number | null,
   *   ghostLabel: string,
   *   isReferenceGhost: boolean,
   *   sectorSplits: { sector: number, sectorIndex: number, timeSec: number | null, refTimeSec: number | null, deltaSec: number | null }[]
   * }}
   */
  finishRun(finishTimeSec, finalState = null) {
    this._runActive = false;
    // Trigger smooth fade-out if the ghost is currently visible (never pop instantaneously)
    if (this._ghostGroup && this._ghostGroup.visible && this._fadeAlpha > 0.001) {
      this._fadingOut = true;
    } else if (this._ghostGroup) {
      this._ghostGroup.visible = false;
    }

    const prevPbTimeSec = this._playerPbTimeSec;
    const refSplits = this._pbSplits ? this._pbSplits.slice() : null;
    const sectorSplits = this._runSplits.map((timeSec, idx) => {
      const hasTime = typeof timeSec === 'number' && Number.isFinite(timeSec);
      const refTimeSec = refSplits && typeof refSplits[idx] === 'number' && Number.isFinite(refSplits[idx])
        ? refSplits[idx]
        : null;
      const deltaSec = hasTime && refTimeSec !== null ? round3(timeSec - refTimeSec) : null;
      return {
        sector: idx + 1,
        sectorIndex: idx,
        timeSec: hasTime ? round3(timeSec) : null,
        refTimeSec: refTimeSec !== null ? round3(refTimeSec) : null,
        deltaSec,
      };
    });

    const validFinish = typeof finishTimeSec === 'number' && Number.isFinite(finishTimeSec) && finishTimeSec > 0;
    if (!validFinish) {
      return {
        isNewPB: false,
        pbTimeSec: this._playerPbTimeSec,
        prevPbTimeSec,
        ghostTimeSec: this._pbTimeSec,
        ghostLabel: this.getGhostLabel(),
        isReferenceGhost: this._isReferenceGhost,
        sectorSplits,
      };
    }

    // 1. Update personal record immediately on any valid PB (no 52s lockout)
    const isNewPB = prevPbTimeSec === null || finishTimeSec < prevPbTimeSec;
    if (isNewPB) {
      this._playerPbTimeSec = finishTimeSec;
      this._playerPbSplits = this._runSplits.slice();
    }

    // 2. Always snapshot the just-completed run's samples (including final finishSample)
    //    so TV Replay can read it even when the run did not beat the player's PB.
    const samples = this._runSamples.slice(0, MAX_SAMPLES);
    let finishSample = null;

    if (finalState && typeof finalState === 'object') {
      const fx = typeof finalState.x === 'number'
        ? finalState.x
        : finalState.position && typeof finalState.position.x === 'number'
          ? finalState.position.x
          : this._lastRawX;
      const fy = typeof finalState.y === 'number'
        ? finalState.y
        : finalState.position && typeof finalState.position.y === 'number'
          ? finalState.position.y
          : this._lastRawY;
      const fz = typeof finalState.z === 'number'
        ? finalState.z
        : finalState.position && typeof finalState.position.z === 'number'
          ? finalState.position.z
          : this._lastRawZ;
      const fYaw = typeof finalState.yaw === 'number' && Number.isFinite(finalState.yaw) ? finalState.yaw : this._lastRawYaw;
      const fPitch = typeof finalState.pitch === 'number' && Number.isFinite(finalState.pitch) ? finalState.pitch : this._lastRawPitch;
      const fRoll = typeof finalState.roll === 'number' && Number.isFinite(finalState.roll) ? finalState.roll : this._lastRawRoll;
      const fWhip = typeof finalState.airWhipAngle === 'number' && Number.isFinite(finalState.airWhipAngle)
        ? finalState.airWhipAngle
        : (typeof finalState.whip === 'number' && Number.isFinite(finalState.whip) ? finalState.whip : this._lastRawWhip);
      const fFork = typeof finalState.forkCompression === 'number' && Number.isFinite(finalState.forkCompression)
        ? clamp(finalState.forkCompression, 0, 1)
        : (typeof finalState.fork === 'number' && Number.isFinite(finalState.fork) ? clamp(finalState.fork, 0, 1) : this._lastRawFork);
      const fRear = typeof finalState.rearCompression === 'number' && Number.isFinite(finalState.rearCompression)
        ? clamp(finalState.rearCompression, 0, 1)
        : (typeof finalState.rear === 'number' && Number.isFinite(finalState.rear) ? clamp(finalState.rear, 0, 1) : this._lastRawRear);
      const fSpeed = readStateSpeedMs(finalState);

      finishSample = [
        round3(finishTimeSec),
        round2(fx),
        round2(fy),
        round2(fz),
        round3(fYaw),
        round3(fPitch),
        round3(fRoll),
        round3(fWhip),
        round2(fFork),
        round2(fRear),
        round2(fSpeed),
      ];
    } else if (this._lastRawValid) {
      finishSample = [
        round3(finishTimeSec),
        round2(this._lastRawX),
        round2(this._lastRawY),
        round2(this._lastRawZ),
        round3(this._lastRawYaw),
        round3(this._lastRawPitch),
        round3(this._lastRawRoll),
        round3(this._lastRawWhip),
        round2(this._lastRawFork),
        round2(this._lastRawRear),
        round2(this._lastRawSpeed),
      ];
    } else if (samples.length > 0) {
      const last = samples[samples.length - 1];
      finishSample = [
        round3(finishTimeSec),
        last[1], last[2], last[3],
        last[4], last[5], last[6],
        last[7] ?? 0, last[8] ?? 0.12, last[9] ?? 0.12, last[10] ?? 0,
      ];
    }

    if (finishSample) {
      if (samples.length > 0 && samples[samples.length - 1][0] >= finishTimeSec - 1e-4) {
        samples[samples.length - 1] = finishSample;
      } else if (samples.length < MAX_SAMPLES) {
        samples.push(finishSample);
      } else {
        samples[samples.length - 1] = finishSample;
      }
    }

    this._lastCompletedRunSamples = samples.length > 0 ? samples.slice() : null;

    // 3. Race the player's own PB ghost as soon as they have completed a valid run
    //    that sets or beats their PB (even if slower than 52.0s reference pace).
    const shouldReplaceGhost = isNewPB || (this._isReferenceGhost && this._runSamples.length >= 1);

    if (shouldReplaceGhost && samples.length >= 2) {
      this._isReferenceGhost = false;
      this._pbTimeSec = finishTimeSec;
      this._pbSplits = this._runSplits.slice();
      this._pbSamples = samples;
      this._applyGhostColorAndOpacity(this._fadeAlpha);
    }

    if (isNewPB || shouldReplaceGhost) {
      this._savePB();
    }

    return {
      isNewPB,
      pbTimeSec: this._playerPbTimeSec,
      prevPbTimeSec,
      ghostTimeSec: this._pbTimeSec,
      ghostLabel: this.getGhostLabel(),
      isReferenceGhost: this._isReferenceGhost,
      sectorSplits,
    };
  }

  /**
   * Returns samples for the just-finished run (if >= 2), falling back to
   * active run samples (if >= 2), then PB/reference ghost samples (if >= 2),
   * or null if none are available.
   */
  getLastRunSamples() {
    if (this._lastCompletedRunSamples && this._lastCompletedRunSamples.length >= 2) {
      return this._lastCompletedRunSamples;
    }
    if (this._runSamples && this._runSamples.length >= 2) {
      return this._runSamples;
    }
    if (this._pbSamples && this._pbSamples.length >= 2) {
      return this._pbSamples;
    }
    return null;
  }

  /**
   * Returns current Personal Best and active ghost metadata.
   */
  getPB() {
    return {
      pbTimeSec: this._playerPbTimeSec !== null ? this._playerPbTimeSec : this._pbTimeSec,
      pbSplits: this._playerPbSplits
        ? this._playerPbSplits.slice()
        : (this._pbSplits ? this._pbSplits.slice() : null),
      playerPbTimeSec: this._playerPbTimeSec,
      playerPbSplits: this._playerPbSplits ? this._playerPbSplits.slice() : null,
      ghostTimeSec: this._pbTimeSec,
      ghostLabel: this.getGhostLabel(),
      hasGhost: this._pbSamples.length >= 2,
      isReference: this._isReferenceGhost,
      referencePaceSec: this._referencePaceSec,
    };
  }

  /**
   * Removes ghost mesh from scene and disposes all geometries and materials.
   */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._runActive = false;
    this._fadingOut = false;

    if (this._ghostGroup && this.scene && typeof this.scene.remove === 'function') {
      this.scene.remove(this._ghostGroup);
    }
    this._ghostGroup = null;
    this._ghostBodyGroup = null;
    this._frontWheelMount = null;
    this._frontWheelSpin = null;
    this._rearWheelSpin = null;
    this._forkGroup = null;
    this._forkL = null;
    this._forkR = null;
    this._shaderMaterial = null;

    for (const geo of this._geometries) {
      try {
        if (geo && typeof geo.dispose === 'function') geo.dispose();
      } catch {
        // Ignore disposal errors
      }
    }
    this._geometries.length = 0;

    for (const mat of this._materials) {
      try {
        if (mat && typeof mat.dispose === 'function') mat.dispose();
      } catch {
        // Ignore disposal errors
      }
    }
    this._materials.length = 0;
    this._materialBaseOpacities.length = 0;
  }
}
