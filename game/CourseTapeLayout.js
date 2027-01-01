/**
 * CourseTapeLayout.js
 * Terrain-Aware Course Tape & Stake Layout Generator (Pure ES module, zero external imports).
 *
 * APEX DH-29 // ROSELINE STAGE v19
 *
 * Exports:
 *   buildCourseTapeLayout(track, options = {})
 *
 * Computes grounded pole coordinates, subtle slope-matched lean, adaptive curvature/grade
 * arc-length spacing (keeps stakes evenly spaced ~5–7m apart on sharp ±65° switchbacks),
 * dynamic startZ/finishZ & manifest feature-gap exclusion filtering (never pierces wood
 * ramps, bridges, drops, or wall-rides), recursive convex-crest subdivision (prevents ribbons
 * slicing through dirt mounds/berms), and terrain-safe catenary ribbon sag with dual-tier
 * catch-fencing on high-curvature outer berms.
 */

const BASE_SAMPLE_EPS = 0.14;
const POLE_EMBED_DEPTH = 0.24;
const POLE_HEIGHT = 1.02;
const CLIP_TOP_OFFSET = 0.90;
const CLIP_MID_OFFSET = 0.50;
const LOWER_TIER_WIDTH_SCALE = 0.85;
const NORMAL_LEAN_FACTOR = 0.12;
const MAX_LEAN_RAD = 0.14;

const DEFAULT_EDGE_OFFSET = 0.42;
const MIN_CLEARANCE_ABOVE_TERRAIN = 0.35;
const CREST_CLEARANCE_THRESHOLD = 0.35;
const MAX_CREST_SUBDIV_DEPTH = 2;
const DUAL_TAPE_CURVATURE_THRESHOLD = 0.015;
const CHORD_SAMPLE_TS = [0.25, 0.5, 0.75];

const DEFAULT_MIN_STEP_ARC = 5.2;
const DEFAULT_MAX_STEP_ARC = 9.6;
const SPLIT_MAX_STEP_ARC = 6.5;
const SPLIT_FLARE_PAD = 10.0;
const SPLIT_FORK_SIGN_CLEARANCE = 2.0;
const SIGNAGE_EXCLUSION_RADIUS = 1.6;
const MIN_COS_YAW = 0.35;

const DEFAULT_RUN_SPECS = [
  { name: 'StartSBermLeft', zStart: 16, zEnd: 106, sideSign: -1 },
  { name: 'StartSBermRight', zStart: 16, zEnd: 106, sideSign: 1 },

  { name: 'PostKicker1Left', zStart: 128, zEnd: 228, sideSign: -1 },
  { name: 'PostKicker1Right', zStart: 128, zEnd: 228, sideSign: 1 },

  { name: 'DropApproachLeft', zStart: 254, zEnd: 294, sideSign: -1 },
  { name: 'DropApproachRight', zStart: 254, zEnd: 294, sideSign: 1 },

  { name: 'DropTransitionLeft', zStart: 310, zEnd: 336, sideSign: -1 },
  { name: 'DropTransitionRight', zStart: 310, zEnd: 336, sideSign: 1 },

  { name: 'PostWallrideChicaneLeft', zStart: 366, zEnd: 426, sideSign: -1 },
  { name: 'PostWallrideChicaneRight', zStart: 366, zEnd: 426, sideSign: 1 },

  { name: 'SplitLineLeft', zStart: 454, zEnd: 534, sideSign: -1 },
  { name: 'SplitLineRight', zStart: 454, zEnd: 534, sideSign: 1 },
  { name: 'SplitLineCenter', zStart: 454, zEnd: 534, sideSign: 0 },

  { name: 'FinalStepUpFinishLeft', zStart: 556, zEnd: 688, sideSign: -1 },
  { name: 'FinalStepUpFinishRight', zStart: 556, zEnd: 688, sideSign: 1 },
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function finiteOr(v, fallback = 0) {
  return Number.isFinite(v) ? v : fallback;
}

function estimateSlopeAtZ(track, z, eps = 0.75) {
  const c0 = track.getTrackCenterAtZ(z - eps);
  const c1 = track.getTrackCenterAtZ(z + eps);
  const y0 = finiteOr(c0 && c0.cy, 0);
  const y1 = finiteOr(c1 && c1.cy, 0);
  return (y1 - y0) / (2 * eps);
}

/**
 * Normalize a manifest zone entry (object with zMin/zMax or zCenter/z, or plain number)
 * into a padded [zStart, zEnd] exclusion interval.
 */
function normalizeExclusionInterval(zone, padBefore = 2.0, padAfter = 2.0, defaultHalf = 9.0) {
  if (zone == null) return null;
  if (typeof zone === 'number' && Number.isFinite(zone)) {
    return { zMin: zone - defaultHalf - padBefore, zMax: zone + defaultHalf + padAfter };
  }
  if (typeof zone === 'object') {
    if (Number.isFinite(zone.zMin) && Number.isFinite(zone.zMax)) {
      return { zMin: zone.zMin - padBefore, zMax: zone.zMax + padAfter };
    }
    const center = Number.isFinite(zone.zCenter) ? zone.zCenter : (Number.isFinite(zone.z) ? zone.z : null);
    if (center !== null) {
      const half = Number.isFinite(zone.halfLen) ? zone.halfLen : defaultHalf;
      return { zMin: center - half - padBefore, zMax: center + half + padAfter };
    }
  }
  return null;
}

/**
 * Merge overlapping [zMin, zMax] exclusion intervals.
 */
function mergeIntervals(intervals) {
  if (intervals.length <= 1) return intervals.slice();
  const sorted = intervals.slice().sort((a, b) => a.zMin - b.zMin);
  const merged = [{ zMin: sorted[0].zMin, zMax: sorted[0].zMax }];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const prev = merged[merged.length - 1];
    if (cur.zMin <= prev.zMax + 2.0) {
      if (cur.zMax > prev.zMax) prev.zMax = cur.zMax;
    } else {
      merged.push({ zMin: cur.zMin, zMax: cur.zMax });
    }
  }
  return merged;
}

/**
 * Normalize manifest.splitZones (falling back to proLineZones / proLineZone for backward
 * compatibility) into an array of { id, zMin, zMax, aLineSide, kind }.
 */
function getSplitZones(manifest) {
  if (!manifest || typeof manifest !== 'object') return [];
  const raw = Array.isArray(manifest.splitZones) && manifest.splitZones.length > 0
    ? manifest.splitZones
    : Array.isArray(manifest.proLineZones) && manifest.proLineZones.length > 0
      ? manifest.proLineZones
      : manifest.proLineZone
        ? [manifest.proLineZone]
        : [];
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const z = raw[i];
    if (!z || !Number.isFinite(z.zMin) || !Number.isFinite(z.zMax) || z.zMax <= z.zMin) continue;
    out.push({
      id: typeof z.id === 'string' && z.id.length > 0 ? z.id : String(i),
      zMin: z.zMin,
      zMax: z.zMax,
      aLineSide: z.aLineSide === -1 || z.aLineSide === 1 ? z.aLineSide : (z.aLineSide === 'left' ? -1 : z.aLineSide === 'right' ? 1 : 0),
      kind: typeof z.kind === 'string' ? z.kind : 'split',
    });
  }
  return out;
}

/**
 * Check whether z falls inside any split zone or its entry/exit flare padding band.
 */
function isInsideSplitZoneBand(splitZones, z, pad = SPLIT_FLARE_PAD) {
  for (let i = 0; i < splitZones.length; i++) {
    const sz = splitZones[i];
    if (z >= sz.zMin - pad && z <= sz.zMax + pad) return true;
  }
  return false;
}

/**
 * Collect small exclusion circles around split fork signage and optional landing zone markers
 * so course tape stakes never clip through warning signs.
 */
function buildSignageExclusions(track, splitZones, options = {}) {
  const markers = [];
  const manifest = track.manifest || {};

  // Split fork entry / exit center signage clearance
  for (let i = 0; i < splitZones.length; i++) {
    const sz = splitZones[i];
    const cEntry = track.getTrackCenterAtZ(sz.zMin);
    if (cEntry) {
      markers.push({
        x: finiteOr(cEntry.cx, 0),
        z: sz.zMin,
        radius: 1.8,
        centerOnly: true,
      });
    }
    const cExit = track.getTrackCenterAtZ(sz.zMax);
    if (cExit) {
      markers.push({
        x: finiteOr(cExit.cx, 0),
        z: sz.zMax,
        radius: 1.5,
        centerOnly: true,
      });
    }
  }

  const pushMarkers = (arr) => {
    if (!Array.isArray(arr)) return;
    for (let i = 0; i < arr.length; i++) {
      const m = arr[i];
      if (!m || typeof m !== 'object') continue;
      if (Number.isFinite(m.x) && Number.isFinite(m.z)) {
        markers.push({
          x: m.x,
          z: m.z,
          radius: Math.max(0.5, finiteOr(m.radius, SIGNAGE_EXCLUSION_RADIUS)),
          centerOnly: Boolean(m.centerOnly),
        });
      }
    }
  };

  pushMarkers(manifest.signageMarkers);
  pushMarkers(manifest.landingZoneMarkers);
  pushMarkers(manifest.forkSigns);
  pushMarkers(options.signageExclusions);

  return markers;
}

function isExcludedBySignage(x, z, sideSign, signageExclusions) {
  for (let i = 0; i < signageExclusions.length; i++) {
    const m = signageExclusions[i];
    if (m.centerOnly && sideSign !== 0) continue;
    const dx = x - m.x;
    const dz = z - m.z;
    if (dx * dx + dz * dz < m.radius * m.radius) return true;
  }
  return false;
}

/**
 * Dynamically build left/right (and split-line center divider) course tape runs
 * across [track.startZ, track.finishZ] with feature-gap exclusions read from track.manifest.
 */
function buildDynamicRunSpecsFromTrack(track) {
  const manifest = track.manifest || {};
  const startZ = finiteOr(track.startZ, finiteOr(manifest.startZ, 8));
  const finishZ = finiteOr(track.finishZ, finiteOr(manifest.finishZ, finiteOr(manifest.length, 700)));
  const tapeStart = startZ + 8;
  const tapeEnd = finishZ - 12;
  if (!(tapeEnd > tapeStart + 4)) return DEFAULT_RUN_SPECS;

  const exclusions = [];
  const pushZones = (val, padBefore, padAfter, defaultHalf) => {
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        const iv = normalizeExclusionInterval(val[i], padBefore, padAfter, defaultHalf);
        if (iv) exclusions.push(iv);
      }
    } else if (val != null) {
      const iv = normalizeExclusionInterval(val, padBefore, padAfter, defaultHalf);
      if (iv) exclusions.push(iv);
    }
  };

  pushZones(manifest.bridgeZone, 2.0, 2.0, 11.0);
  pushZones(manifest.bridgeZones, 2.0, 2.0, 11.0);
  pushZones(manifest.dropZone, 2.0, 5.0, 6.0);
  pushZones(manifest.dropZones, 2.0, 5.0, 6.0);
  pushZones(manifest.wallRideZone, 4.0, 4.0, 11.0);
  pushZones(manifest.wallRideZones, 4.0, 4.0, 11.0);
  pushZones(manifest.kickers, 2.0, 4.0, 8.0);
  pushZones(manifest.kicker, 2.0, 4.0, 8.0);

  const mergedExclusions = mergeIntervals(exclusions);

  // Subtract exclusion gaps from [tapeStart, tapeEnd]
  const segments = [];
  let cursor = tapeStart;
  for (let i = 0; i < mergedExclusions.length; i++) {
    const gap = mergedExclusions[i];
    if (gap.zMax <= cursor) continue;
    if (gap.zMin >= tapeEnd) break;
    if (gap.zMin - cursor >= 6.0) {
      segments.push({ zStart: cursor, zEnd: gap.zMin });
    }
    cursor = Math.max(cursor, gap.zMax);
  }
  if (tapeEnd - cursor >= 6.0) {
    segments.push({ zStart: cursor, zEnd: tapeEnd });
  }

  const specs = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    specs.push({ name: `CourseSeg${i}Left`, zStart: seg.zStart, zEnd: seg.zEnd, sideSign: -1 });
    specs.push({ name: `CourseSeg${i}Right`, zStart: seg.zStart, zEnd: seg.zEnd, sideSign: 1 });
  }

  // Add center divider tape for manifest.splitZones (with proLineZone fallback),
  // leaving clearance at entry/exit fork signage so stakes never clip warning signs.
  const splitZones = getSplitZones(manifest);
  for (let i = 0; i < splitZones.length; i++) {
    const sz = splitZones[i];
    const pad = sz.zMax - sz.zMin >= 12.0 ? SPLIT_FORK_SIGN_CLEARANCE : 0;
    const zMin = Math.max(tapeStart, sz.zMin + pad);
    const zMax = Math.min(tapeEnd, sz.zMax - pad);
    if (zMax - zMin >= 6.0) {
      specs.push({ name: `SplitLineCenter_${sz.id}`, zStart: zMin, zEnd: zMax, sideSign: 0 });
    }
  }

  return specs.length > 0 ? specs : DEFAULT_RUN_SPECS;
}

/**
 * Determine whether a sideSign lies on the outside of a curve at given curvature.
 * In DownhillTerrainTrack.js: positive curvature bends toward +X, so outside is -X (sideSign = -1).
 */
function isOutsideOfCorner(curvature, sideSign) {
  if (sideSign === 0) return false;
  if (Math.abs(curvature) <= 1e-6) return false;
  return curvature * sideSign < 0;
}

/**
 * Compute adaptive step spacing in world arc-length:
 * - Tighter (~5.2–6.6m) on high curvature or sharp slope transitions
 * - Tightened to <= splitMaxStepArc (6.5m) inside widened splitZones & entry/exit flares
 * - Wider (~8.5–9.6m) on straights and steady grades
 */
function computeAdaptiveStepArc(
  track,
  z,
  curvature,
  minArc = DEFAULT_MIN_STEP_ARC,
  maxArc = DEFAULT_MAX_STEP_ARC,
  splitZones = [],
  splitMaxStepArc = SPLIT_MAX_STEP_ARC
) {
  const absCurv = Math.abs(finiteOr(curvature, 0));
  const curvFactor = clamp((absCurv - 0.004) / 0.022, 0, 1);

  const sPrev = estimateSlopeAtZ(track, z - 2.0, 0.75);
  const sNext = estimateSlopeAtZ(track, z + 2.0, 0.75);
  const slopeChange = Math.abs(sNext - sPrev);
  const slopeFactor = clamp((slopeChange - 0.04) / 0.14, 0, 1);

  const tightness = Math.max(curvFactor, slopeFactor);
  // Smooth blend from maxArc (straights) down to minArc (tight berms / crests)
  let stepArc = lerp(maxArc, minArc, tightness);

  // Tighten post spacing inside widened A/B split zones and their entry/exit flares
  // so outer tape hugs the widened corridor without cutting chords across either lane.
  if (splitZones.length > 0 && isInsideSplitZoneBand(splitZones, z, SPLIT_FLARE_PAD)) {
    stepArc = Math.min(stepArc, Math.max(minArc, splitMaxStepArc));
  }

  return stepArc;
}

/**
 * Multi-point ground sampling around (x, z) with ±0.14m cross pattern.
 * Guarantees yGround sits at the lowest downhill corner of the base collar.
 */
function samplePoleGrounding(track, x, z, sampleEps = BASE_SAMPLE_EPS) {
  const yC = finiteOr(track.getTerrainHeight(x, z), 0);
  const yL = finiteOr(track.getTerrainHeight(x - sampleEps, z), yC);
  const yR = finiteOr(track.getTerrainHeight(x + sampleEps, z), yC);
  const yB = finiteOr(track.getTerrainHeight(x, z - sampleEps), yC);
  const yF = finiteOr(track.getTerrainHeight(x, z + sampleEps), yC);

  const yGround = Math.min(yC, yL, yR, yF, yB);
  const embedY = yGround - POLE_EMBED_DEPTH;
  const clipTopY = yGround + CLIP_TOP_OFFSET;
  const clipMidY = yGround + CLIP_MID_OFFSET;

  // Local terrain normal via central finite differences
  const rawNx = yL - yR;
  const rawNy = 2 * sampleEps;
  const rawNz = yB - yF;
  const nLen = Math.hypot(rawNx, rawNy, rawNz) || 1;
  const normalX = rawNx / nLen;
  const normalY = rawNy / nLen;
  const normalZ = rawNz / nLen;

  // Subtle pole lean (12% toward terrain normal, clamped <= 0.14 rad total)
  let leanX = normalX * NORMAL_LEAN_FACTOR;
  let leanZ = normalZ * NORMAL_LEAN_FACTOR;
  const leanMag = Math.hypot(leanX, leanZ);
  if (leanMag > MAX_LEAN_RAD && leanMag > 1e-8) {
    const scale = MAX_LEAN_RAD / leanMag;
    leanX *= scale;
    leanZ *= scale;
  }
  leanX = clamp(leanX, -MAX_LEAN_RAD, MAX_LEAN_RAD);
  leanZ = clamp(leanZ, -MAX_LEAN_RAD, MAX_LEAN_RAD);

  return {
    yGround,
    embedY,
    poleHeight: POLE_HEIGHT,
    clipTopY,
    clipMidY,
    normalX,
    normalY,
    normalZ,
    leanX,
    leanZ,
  };
}

/**
 * Compute natural tension, desired catenary sag, and terrain-safe maximum sag.
 */
function computeSpanSag(track, ax, ay, az, bx, by, bz, spanLen, isCornerSpan) {
  const safeLen = Math.max(finiteOr(spanLen, 0.001), 0.001);

  // Shorter spans and outer-corner spans are pulled tighter; longer straights droop slightly more
  const lengthLoosen = clamp((safeLen - 6.0) / 5.0, 0, 1);
  const cornerTighten = isCornerSpan ? 0.12 : 0;
  const tension = clamp(0.84 - lengthLoosen * 0.24 + cornerTighten, 0.55, 0.92);

  const rawSag = clamp(
    0.03 + safeLen * safeLen * 0.0022 * (1.35 - tension),
    0.05,
    0.28
  );

  // Sample terrain clearance at t = 0.25, 0.5, 0.75 along the span chord
  let minClearance = Infinity;
  for (let i = 0; i < CHORD_SAMPLE_TS.length; i++) {
    const t = CHORD_SAMPLE_TS[i];
    const sx = lerp(ax, bx, t);
    const sy = lerp(ay, by, t);
    const sz = lerp(az, bz, t);
    const terrainY = finiteOr(track.getTerrainHeight(sx, sz), sy - 1.0);
    const clearance = sy - terrainY - MIN_CLEARANCE_ABOVE_TERRAIN;
    if (clearance < minClearance) {
      minClearance = clearance;
    }
  }

  const maxSafeSag = Math.max(0.02, Math.min(0.28, finiteOr(minClearance, 0.28)));
  const sagDepth = Math.min(rawSag, maxSafeSag);

  return { tension, rawSag, maxSafeSag, sagDepth };
}

/**
 * Sample the chord between postA and postB at t = 0.25, 0.5, 0.75 and return
 * the worst convex-crest violation where terrainY(t) > lerp(clipTopA, clipTopB, t) - threshold.
 */
function findConvexCrestViolation(track, postA, postB, clearanceThreshold = CREST_CLEARANCE_THRESHOLD) {
  let worstViolation = 0;
  let worstT = 0.5;
  let worstX = 0;
  let worstZ = 0;

  for (let i = 0; i < CHORD_SAMPLE_TS.length; i++) {
    const t = CHORD_SAMPLE_TS[i];
    const sx = lerp(postA.x, postB.x, t);
    const sz = lerp(postA.z, postB.z, t);
    const chordY = lerp(postA.clipTopY, postB.clipTopY, t);
    const terrainY = finiteOr(track.getTerrainHeight(sx, sz), chordY - 1.0);
    const violation = terrainY - (chordY - clearanceThreshold);
    if (violation > worstViolation) {
      worstViolation = violation;
      worstT = t;
      worstX = sx;
      worstZ = sz;
    }
  }

  return worstViolation > 0
    ? { violation: worstViolation, t: worstT, x: worstX, z: worstZ }
    : null;
}

/**
 * Build a complete terrain-aware course tape layout for the given track instance.
 *
 * @param {object} track - Track exposing getTrackCenterAtZ(z), getTerrainHeight(x, z), getSurfaceAt(x, z).
 * @param {object} [options={}]
 * @returns {{ runs: Array, posts: Array, spans: Array, stats: object }}
 */
export function buildCourseTapeLayout(track, options = {}) {
  if (
    !track ||
    typeof track.getTrackCenterAtZ !== 'function' ||
    typeof track.getTerrainHeight !== 'function' ||
    typeof track.getSurfaceAt !== 'function'
  ) {
    throw new TypeError(
      'buildCourseTapeLayout requires track with getTrackCenterAtZ, getTerrainHeight, and getSurfaceAt'
    );
  }

  const hasDynamicBounds =
    Boolean(track.manifest) || Number.isFinite(track.startZ) || Number.isFinite(track.finishZ);
  const runSpecs = Array.isArray(options.runs)
    ? options.runs
    : hasDynamicBounds
      ? buildDynamicRunSpecsFromTrack(track)
      : DEFAULT_RUN_SPECS;
  const edgeOffset = finiteOr(options.edgeOffset, DEFAULT_EDGE_OFFSET);
  const centerDividerOffset = finiteOr(options.centerDividerOffset, 0);
  const sampleEps = Math.max(0.05, finiteOr(options.baseSampleEps, BASE_SAMPLE_EPS));
  const minStepArc = Math.max(
    2.0,
    finiteOr(options.minStepArc, finiteOr(options.minStepZ, DEFAULT_MIN_STEP_ARC))
  );
  const maxStepArc = Math.max(
    minStepArc,
    finiteOr(options.maxStepArc, finiteOr(options.maxStepZ, DEFAULT_MAX_STEP_ARC))
  );
  const dualTapeCurvThreshold = Math.max(
    0.005,
    finiteOr(options.dualTapeCurvatureThreshold, DUAL_TAPE_CURVATURE_THRESHOLD)
  );
  const crestClearanceThreshold = Math.max(
    0.05,
    finiteOr(options.crestClearanceThreshold, CREST_CLEARANCE_THRESHOLD)
  );
  const maxCrestSubdivDepth = Math.max(
    0,
    Math.floor(finiteOr(options.maxCrestSubdivDepth, MAX_CREST_SUBDIV_DEPTH))
  );
  const excludedSurfaces = new Set(options.excludedSurfaces || ['wood', 'wallride']);

  const splitZones = getSplitZones(track.manifest);
  const splitMaxStepArc = Math.max(
    minStepArc,
    finiteOr(options.splitMaxStepArc, SPLIT_MAX_STEP_ARC)
  );
  const signageExclusions = buildSignageExclusions(track, splitZones, options);

  const runs = [];
  const posts = [];
  const spans = [];

  let skippedFeaturePoints = 0;
  let skippedSignagePoints = 0;
  let dualTapePosts = 0;
  let crestSubdivisions = 0;
  let lowerTierSpans = 0;
  let minSpanLen = Infinity;
  let maxSpanLen = 0;
  let maxSagDepth = 0;
  let tensionSum = 0;

  function emitSpan(spec, runIndex, spanIndices, postAIndex, postBIndex, absCurv) {
    const postA = posts[postAIndex];
    const postB = posts[postBIndex];

    const ax = postA.x;
    const ay = postA.clipTopY;
    const az = postA.z;
    const bx = postB.x;
    const by = postB.clipTopY;
    const bz = postB.z;

    const spanLen = Math.hypot(bx - ax, by - ay, bz - az);
    const isCornerSpan = postA.isDualTape || postB.isDualTape || absCurv > 0.01;
    const sag = computeSpanSag(track, ax, ay, az, bx, by, bz, spanLen, isCornerSpan);

    const spanIndex = spans.length;
    spans.push({
      id: `${spec.name}_S${spanIndices.length}`,
      runIndex,
      postAIndex,
      postBIndex,
      ax,
      ay,
      az,
      bx,
      by,
      bz,
      spanLen,
      tension: sag.tension,
      sagDepth: sag.sagDepth,
      maxSafeSag: sag.maxSafeSag,
      isLowerTier: false,
      tier: 'upper',
      widthScale: 1.0,
    });
    spanIndices.push(spanIndex);

    if (spanLen < minSpanLen) minSpanLen = spanLen;
    if (spanLen > maxSpanLen) maxSpanLen = spanLen;
    if (sag.sagDepth > maxSagDepth) maxSagDepth = sag.sagDepth;
    tensionSum += sag.tension;

    // Add lower catch-fencing ribbon tier on high-curvature outer berms
    if (postA.isDualTape || postB.isDualTape) {
      const lax = postA.x;
      const lay = postA.clipMidY;
      const laz = postA.z;
      const lbx = postB.x;
      const lby = postB.clipMidY;
      const lbz = postB.z;
      const lowerLen = Math.hypot(lbx - lax, lby - lay, lbz - laz);
      const lowerSag = computeSpanSag(track, lax, lay, laz, lbx, lby, lbz, lowerLen, true);

      const lowerSpanIndex = spans.length;
      spans.push({
        id: `${spec.name}_S${spanIndices.length}_LOW`,
        runIndex,
        postAIndex,
        postBIndex,
        ax: lax,
        ay: lay,
        az: laz,
        bx: lbx,
        by: lby,
        bz: lbz,
        spanLen: lowerLen,
        tension: lowerSag.tension,
        sagDepth: lowerSag.sagDepth,
        maxSafeSag: lowerSag.maxSafeSag,
        isLowerTier: true,
        tier: 'lower',
        widthScale: LOWER_TIER_WIDTH_SCALE,
      });
      spanIndices.push(lowerSpanIndex);
      lowerTierSpans++;

      if (lowerLen < minSpanLen) minSpanLen = lowerLen;
      if (lowerLen > maxSpanLen) maxSpanLen = lowerLen;
      if (lowerSag.sagDepth > maxSagDepth) maxSagDepth = lowerSag.sagDepth;
      tensionSum += lowerSag.tension;
    }
  }

  /**
   * Recursively connect postA -> postB, inserting grounded intermediate poles
   * at convex dirt-mound/berm crests whenever terrainY(t) > lerp(clipTopA, clipTopB, t) - 0.35.
   * If a crest falls on an excluded surface (wood, wallride), skip emitting the span cleanly
   * so the ribbon chain breaks around the feature instead of stretching through it.
   */
  function connectPostsWithCrestSubdivision(
    spec,
    runIndex,
    sideSign,
    runOffset,
    postIndices,
    spanIndices,
    postAIndex,
    postBIndex,
    absCurv,
    depth
  ) {
    if (depth < maxCrestSubdivDepth) {
      const postA = posts[postAIndex];
      const postB = posts[postBIndex];
      const crest = findConvexCrestViolation(track, postA, postB, crestClearanceThreshold);

      if (crest) {
        const cMid = track.getTrackCenterAtZ(crest.z);
        const midCx = finiteOr(cMid && cMid.cx, 0);
        const midYaw = finiteOr(cMid && cMid.yaw, 0);
        const midHalfWidth = finiteOr(cMid && cMid.halfWidth, 1.95);
        const midCosY = Math.sign(Math.cos(midYaw) || 1) * Math.max(Math.abs(Math.cos(midYaw)), MIN_COS_YAW);
        const midSLat = sideSign === 0 ? runOffset : sideSign * (midHalfWidth + runOffset);
        const projectedX = midCx + midSLat / midCosY;
        const surf = track.getSurfaceAt(projectedX, crest.z);
        const surfaceName = surf && surf.surface ? surf.surface : 'offtrack';
        const hitSignage = isExcludedBySignage(projectedX, crest.z, sideSign, signageExclusions);

        if (!excludedSurfaces.has(surfaceName) && !hitSignage) {
          const g = samplePoleGrounding(track, projectedX, crest.z, sampleEps);
          const midCurv = finiteOr(cMid && cMid.curvature, 0);
          const midAbsCurv = Math.abs(midCurv);
          const isDualTape =
            midAbsCurv > dualTapeCurvThreshold && isOutsideOfCorner(midCurv, sideSign);

          const midPostIndex = posts.length;
          posts.push({
            id: `${spec.name}_C${midPostIndex}_D${depth + 1}`,
            runIndex,
            sideSign,
            x: projectedX,
            yGround: g.yGround,
            z: crest.z,
            embedY: g.embedY,
            poleHeight: g.poleHeight,
            leanX: g.leanX,
            leanZ: g.leanZ,
            normalX: g.normalX,
            normalY: g.normalY,
            normalZ: g.normalZ,
            clipTopY: g.clipTopY,
            clipMidY: g.clipMidY,
            isDualTape,
          });
          if (isDualTape) dualTapePosts++;
          crestSubdivisions++;

          connectPostsWithCrestSubdivision(
            spec,
            runIndex,
            sideSign,
            runOffset,
            postIndices,
            spanIndices,
            postAIndex,
            midPostIndex,
            Math.max(absCurv, midAbsCurv),
            depth + 1
          );
          postIndices.push(midPostIndex);
          connectPostsWithCrestSubdivision(
            spec,
            runIndex,
            sideSign,
            runOffset,
            postIndices,
            spanIndices,
            midPostIndex,
            postBIndex,
            Math.max(absCurv, midAbsCurv),
            depth + 1
          );
          return;
        }

        // Crest lies on an excluded surface (wood, wallride) or signage clearance zone:
        // break ribbon chain cleanly rather than falling through to emitSpan(postA, postB).
        if (hitSignage) skippedSignagePoints++;
        else skippedFeaturePoints++;
        return;
      }
    }

    emitSpan(spec, runIndex, spanIndices, postAIndex, postBIndex, absCurv);
  }

  for (let runIndex = 0; runIndex < runSpecs.length; runIndex++) {
    const spec = runSpecs[runIndex];
    const zStart = finiteOr(spec.zStart, 0);
    const zEnd = finiteOr(spec.zEnd, zStart);
    const sideSign = spec.sideSign === -1 || spec.sideSign === 1 ? spec.sideSign : 0;
    const runOffset = finiteOr(
      spec.edgeOffset,
      sideSign === 0 ? centerDividerOffset : edgeOffset
    );

    const postIndices = [];
    const spanIndices = [];
    let prevPostIndex = null;
    let z = zStart;

    while (z <= zEnd + 0.001) {
      const zCur = Math.min(z, zEnd);
      const c = track.getTrackCenterAtZ(zCur);
      const cx = finiteOr(c && c.cx, 0);
      const yaw = finiteOr(c && c.yaw, 0);
      const halfWidth = finiteOr(c && c.halfWidth, 1.95);
      const curvature = finiteOr(c && c.curvature, 0);
      const cosY = Math.sign(Math.cos(yaw) || 1) * Math.max(Math.abs(Math.cos(yaw)), MIN_COS_YAW);

      const sLat = sideSign === 0 ? runOffset : sideSign * (halfWidth + runOffset);
      const x = cx + sLat / cosY;

      // Feature exclusion check: never place a pole on wood ramps, bridges, wall-rides, or warning signs
      const surf = track.getSurfaceAt(x, zCur);
      const surfaceName = surf && surf.surface ? surf.surface : 'offtrack';
      const hitSignage = isExcludedBySignage(x, zCur, sideSign, signageExclusions);

      if (excludedSurfaces.has(surfaceName) || hitSignage) {
        if (hitSignage) skippedSignagePoints++;
        else skippedFeaturePoints++;
        // Break contiguous ribbon chain so no span cuts across an excluded feature or sign
        prevPostIndex = null;
      } else {
        const g = samplePoleGrounding(track, x, zCur, sampleEps);
        const absCurv = Math.abs(curvature);
        const isDualTape =
          absCurv > dualTapeCurvThreshold && isOutsideOfCorner(curvature, sideSign);

        const postIndex = posts.length;
        const post = {
          id: `${spec.name}_P${postIndices.length}`,
          runIndex,
          sideSign,
          x,
          yGround: g.yGround,
          z: zCur,
          embedY: g.embedY,
          poleHeight: g.poleHeight,
          leanX: g.leanX,
          leanZ: g.leanZ,
          normalX: g.normalX,
          normalY: g.normalY,
          normalZ: g.normalZ,
          clipTopY: g.clipTopY,
          clipMidY: g.clipMidY,
          isDualTape,
        };

        posts.push(post);
        if (isDualTape) dualTapePosts++;

        if (prevPostIndex !== null) {
          connectPostsWithCrestSubdivision(
            spec,
            runIndex,
            sideSign,
            runOffset,
            postIndices,
            spanIndices,
            prevPostIndex,
            postIndex,
            absCurv,
            0
          );
        }

        postIndices.push(postIndex);
        prevPostIndex = postIndex;
      }

      if (zCur >= zEnd) break;
      const stepArc = computeAdaptiveStepArc(
        track,
        zCur,
        curvature,
        minStepArc,
        maxStepArc,
        splitZones,
        splitMaxStepArc
      );
      const cosAbs = Math.max(Math.abs(Math.cos(yaw)), MIN_COS_YAW);
      const stepZ = Math.max(1.2, stepArc * cosAbs);
      const nextZ = zCur + stepZ;
      // Avoid a tiny stub segment right before zEnd
      const minStubZ = Math.min(2.8, stepZ * 0.55);
      if (zEnd - nextZ > 0 && zEnd - nextZ < minStubZ) {
        z = (zCur + zEnd) * 0.5;
      } else {
        z = nextZ;
      }
    }

    runs.push({
      name: spec.name,
      sideSign,
      postIndices,
      spanIndices,
    });
  }

  const stats = {
    totalRuns: runs.length,
    totalPosts: posts.length,
    totalSpans: spans.length,
    dualTapePosts,
    crestSubdivisions,
    lowerTierSpans,
    skippedFeaturePoints,
    skippedSignagePoints,
    splitZoneCount: splitZones.length,
    minSpanLen: Number.isFinite(minSpanLen) ? minSpanLen : 0,
    maxSpanLen,
    maxSagDepth,
    avgTension: spans.length > 0 ? tensionSum / spans.length : 0,
  };

  return { runs, posts, spans, stats };
}
