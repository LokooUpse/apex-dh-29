/**
 * CourseTapePhysics.js
 * Catenary Tension, Wind Flutter & Bike-Flex Physics System
 * APEX DH-29 // ROSELINE STAGE v6
 *
 * Self-contained ES module with ZERO bare 'three' imports.
 * Pass the THREE namespace directly to `new CourseTapeSystem(THREE, layout, assets, options)`.
 *
 * Draw-call budget:
 *   - 1 InstancedMesh draw call for all grounded flex-poles
 *   - 1 merged BufferGeometry Mesh draw call for all catenary ribbon spans (opaque cutout pass)
 */

const DEFAULT_STIFFNESS = 62.0;
const DEFAULT_DAMPING = 7.2;
const DEFAULT_MAX_BEND = 0.52; // radians
const DEFAULT_SPATIAL_WINDOW_Z = 18.0; // meters
const DEFAULT_WAKE_RADIUS = 2.4; // meters
const DEFAULT_WAKE_MIN_SPEED_KMH = 20.0;
const DEFAULT_IMPACT_RADIUS = 0.85; // meters
const DEFAULT_BIKE_GUST_RADIUS = 4.5; // meters
const RIBBON_SEGMENTS = 10;
const RIBBON_DEFAULT_WIDTH = 0.085; // meters
const RIBBON_LOWER_TIER_WIDTH_SCALE = 0.85; // narrower lower outer-berm catch-fencing tier
const RIBBON_DEFAULT_TENSION = 0.74;
const RIBBON_DEFAULT_SAG = 0.14;
const ACTIVE_EPSILON_ANGLE = 0.0005; // rad
const ACTIVE_EPSILON_VEL = 0.002; // rad/s
const MAX_DT = 0.05; // s
const POLE_HEIGHT_VISUAL_SCALE = 1.28; // radial pole thickness visual scale
const POLE_CHUNK_LENGTH_Z = 105.0; // meters per Z-chunk (~18 chunks on a 1900m course)
const MAX_POLE_CHUNKS = 24; // cap instanced pole chunks for balanced draw calls
const TAPE_CHUNK_LENGTH_Z = 105.0; // meters per Z-chunked tape ribbon (~18-19 chunks on 1900m)
const TAPE_BOUND_INFLATE_M = 0.5; // bounding sphere margin for wind sway & wake
const POLE_EMBED_DEPTH_M = 0.0; // geometry already embeds spike y=-0.24..0.0; keep local y=0 on yGround
const TEAR_HIT_RADIUS = 0.85; // horizontal bike-to-tape collision radius (m)
const TEAR_HIT_RADIUS_SQ = TEAR_HIT_RADIUS * TEAR_HIT_RADIUS;
const TEAR_MIN_SPEED_KMH = 5.0; // minimum bike speed to tear tape
const TEAR_HEIGHT_PAD_BELOW = 0.65; // vertical overlap below span yMin (m)
const TEAR_HEIGHT_PAD_ABOVE = 0.95; // vertical overlap above span yMax (m)
const TEAR_T_MIN = 0.15;
const TEAR_T_MAX = 0.85;
const TEAR_PAIR_MATCH_DIST_SQ = 0.3 * 0.3; // horizontal endpoint tolerance to pair upper/lower ribbons

// Verlet particle chain constants for torn tape physics
const VERLET_NODE_COUNT = RIBBON_SEGMENTS + 1; // 11 nodes per span
const VERLET_GRAVITY = -9.81; // m/s^2
const VERLET_MAX_DT = 0.033; // max Verlet frame dt (s)
const VERLET_SUBSTEP_THRESHOLD = 0.018; // split into 2 substeps when dt exceeds this
const VERLET_CONSTRAINT_ITERS = 4; // distance constraint relaxation passes
const VERLET_AIR_DRAG = 0.965; // velocity damping per 60Hz step in air
const VERLET_GROUND_FRICTION = 0.82; // velocity damping per 60Hz step on dirt
const VERLET_GROUND_CLEARANCE = 0.035; // meters above terrain height
const VERLET_WAKE_RADIUS = 1.6; // bike wake push radius for already-torn ribbons (m)
const VERLET_WAKE_RADIUS_SQ = VERLET_WAKE_RADIUS * VERLET_WAKE_RADIUS;
const VERLET_SLEEP_SPEED = 0.015; // m/s threshold below which node counts as settled
const VERLET_SLEEP_DURATION = 1.5; // seconds of settled motion before sleeping
const VERLET_MIN_HALF_WIDTH = 0.0325; // ensures >= 0.065m visible width even hanging vertically
const VERLET_LOW_SPEED_MS = 1.4; // < 5 km/h stalled/creeping threshold (m/s)
const VERLET_LOW_SPEED_MAX_STRETCH = 1.18; // max per-link stretch ratio vs restLen at low speed
const VERLET_LOW_SPEED_CONTACT_DAMP = 0.65; // stronger velocity damping on low-speed bike contact
const TEAR_PAIR_MULTI_HEIGHT_TOL = 1.2; // max vertical delta (m) for paired dual-tape multi-tear

function markAttrDirtyRange(attr, start, count) {
  if (!attr || count <= 0) return;
  if (typeof attr.addUpdateRange === 'function') {
    attr.addUpdateRange(start, count);
  } else if (attr.updateRange) {
    if (attr.updateRange.count <= 0) {
      attr.updateRange.offset = start;
      attr.updateRange.count = count;
    } else {
      const end = Math.max(attr.updateRange.offset + attr.updateRange.count, start + count);
      attr.updateRange.offset = Math.min(attr.updateRange.offset, start);
      attr.updateRange.count = end - attr.updateRange.offset;
    }
  }
  attr.needsUpdate = true;
}

/**
 * Closest point distance^2 in XZ plane from point (px, pz) to segment A->B.
 * Writes normalized fraction `t` in [0, 1] and `distSq` into `out` (zero GC).
 */
function pointToSegmentDist2D(px, pz, ax, az, bx, bz, out) {
  const abx = bx - ax;
  const abz = bz - az;
  const abLenSq = abx * abx + abz * abz;
  let t = 0.5;
  if (abLenSq > 1e-8) {
    t = ((px - ax) * abx + (pz - az) * abz) / abLenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const cx = ax + abx * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dz = pz - cz;
  out.t = t;
  out.distSq = dx * dx + dz * dz;
  return out.distSq;
}

/**
 * Exact 2D intersection test in XZ plane between bike sweep segment P1->P2
 * and tape span segment A->B. Writes span fraction `t` in [0, 1] into `out.t`.
 * Returns true if the two segments intersect.
 */
function segmentIntersect2D(p1x, p1z, p2x, p2z, ax, az, bx, bz, out) {
  const sx = p2x - p1x;
  const sz = p2z - p1z;
  const rx = bx - ax;
  const rz = bz - az;
  const denom = sx * rz - sz * rx;
  if (Math.abs(denom) < 1e-8) return false;

  const qpx = ax - p1x;
  const qpz = az - p1z;
  const invDenom = 1.0 / denom;
  const u = (qpx * rz - qpz * rx) * invDenom; // along bike sweep P1->P2
  const t = (qpx * sz - qpz * sx) * invDenom; // along tape span A->B
  if (u >= 0 && u <= 1 && t >= 0 && t <= 1) {
    out.t = t;
    out.distSq = 0;
    return true;
  }
  return false;
}

function readVec3(value, fallbackX = 0, fallbackY = 0, fallbackZ = 0) {
  if (!value) return [fallbackX, fallbackY, fallbackZ];
  if (Array.isArray(value)) {
    return [
      Number.isFinite(value[0]) ? value[0] : fallbackX,
      Number.isFinite(value[1]) ? value[1] : fallbackY,
      Number.isFinite(value[2]) ? value[2] : fallbackZ,
    ];
  }
  return [
    Number.isFinite(value.x) ? value.x : fallbackX,
    Number.isFinite(value.y) ? value.y : fallbackY,
    Number.isFinite(value.z) ? value.z : fallbackZ,
  ];
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Normalizes a post entry from `layout.posts` into plain numeric coordinates.
 */
function normalizePost(post) {
  let x = 0;
  let y = 0;
  let z = 0;
  if (post && post.position) {
    [x, y, z] = readVec3(post.position, 0, 0, 0);
  } else if (post) {
    x = Number.isFinite(post.x) ? post.x : 0;
    y = Number.isFinite(post.yGround) ? post.yGround : (Number.isFinite(post.y) ? post.y : 0);
    z = Number.isFinite(post.z) ? post.z : 0;
  }
  const baseRotX = Number.isFinite(post?.baseRotX)
    ? post.baseRotX
    : Number.isFinite(post?.tiltX)
      ? post.tiltX
      : Number.isFinite(post?.leanZ)
        ? post.leanZ
        : 0;
  const baseRotY = Number.isFinite(post?.baseRotY)
    ? post.baseRotY
    : Number.isFinite(post?.rotationY)
      ? post.rotationY
      : Number.isFinite(post?.yaw)
        ? post.yaw
        : 0;
  const baseRotZ = Number.isFinite(post?.baseRotZ)
    ? post.baseRotZ
    : Number.isFinite(post?.tiltZ)
      ? post.tiltZ
      : Number.isFinite(post?.leanX)
        ? -post.leanX
        : 0;
  const scaleX = Number.isFinite(post?.scaleX)
    ? post.scaleX
    : Number.isFinite(post?.scale)
      ? post.scale
      : 1;
  const scaleY = Number.isFinite(post?.scaleY)
    ? post.scaleY
    : Number.isFinite(post?.heightScale)
      ? post.heightScale
      : Number.isFinite(post?.scale)
        ? post.scale
        : 1;
  const scaleZ = Number.isFinite(post?.scaleZ)
    ? post.scaleZ
    : Number.isFinite(post?.scale)
      ? post.scale
      : 1;

  return { x, y, z, baseRotX, baseRotY, baseRotZ, scaleX, scaleY, scaleZ };
}

/**
 * Normalizes a span entry from `layout.spans`.
 */
function normalizeSpan(span, index) {
  const [ax, ay, az] = span?.anchorA
    ? readVec3(span.anchorA)
    : span?.a
      ? readVec3(span.a)
      : [
          Number.isFinite(span?.ax) ? span.ax : 0,
          Number.isFinite(span?.ay) ? span.ay : 0,
          Number.isFinite(span?.az) ? span.az : 0,
        ];

  const [bx, by, bz] = span?.anchorB
    ? readVec3(span.anchorB)
    : span?.b
      ? readVec3(span.b)
      : [
          Number.isFinite(span?.bx) ? span.bx : 0,
          Number.isFinite(span?.by) ? span.by : 0,
          Number.isFinite(span?.bz) ? span.bz : 0,
        ];

  const rawTension = Number.isFinite(span?.tension)
    ? span.tension
    : RIBBON_DEFAULT_TENSION;
  const tension = clamp(rawTension, 0.55, 0.92);

  const rawSag = Number.isFinite(span?.sagDepth)
    ? span.sagDepth
    : Number.isFinite(span?.sag)
      ? span.sag
      : RIBBON_DEFAULT_SAG;
  const sagDepth = Math.max(0, rawSag);

  const isLowerTier = Boolean(span?.isLowerTier) || span?.tier === 'lower';
  const baseWidth = Number.isFinite(span?.width)
    ? span.width
    : Number.isFinite(span?.ribbonWidth)
      ? span.ribbonWidth
      : Number.isFinite(span?.tapeWidth)
        ? span.tapeWidth
        : RIBBON_DEFAULT_WIDTH;
  const widthScale = Number.isFinite(span?.widthScale)
    ? span.widthScale
    : isLowerTier
      ? RIBBON_LOWER_TIER_WIDTH_SCALE
      : 1.0;
  const width = baseWidth * widthScale;

  const phaseOffset = Number.isFinite(span?.phaseOffset)
    ? span.phaseOffset
    : (index * 1.61803398875) % (Math.PI * 2.0);

  return { ax, ay, az, bx, by, bz, tension, sagDepth, width, phaseOffset, isLowerTier };
}

/**
 * Extracts bike position and speed (km/h) from flexible `bikeState` shapes.
 */
function extractBikeState(bikeState, out) {
  const target = out || {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vz: 0,
    speed: 0,
    speedKmh: 0,
    valid: false,
    active: false,
  };

  if (!bikeState) {
    target.x = 0;
    target.y = 0;
    target.z = 0;
    target.vx = 0;
    target.vz = 0;
    target.speed = 0;
    target.speedKmh = 0;
    target.valid = false;
    target.active = false;
    return target;
  }

  let x = 0;
  let y = 0;
  let z = 0;
  const posObj = bikeState.position || bikeState.pos;
  if (posObj) {
    if (Array.isArray(posObj)) {
      x = Number.isFinite(posObj[0]) ? posObj[0] : 0;
      y = Number.isFinite(posObj[1]) ? posObj[1] : 0;
      z = Number.isFinite(posObj[2]) ? posObj[2] : 0;
    } else {
      x = Number.isFinite(posObj.x) ? posObj.x : 0;
      y = Number.isFinite(posObj.y) ? posObj.y : 0;
      z = Number.isFinite(posObj.z) ? posObj.z : 0;
    }
  } else {
    x = Number.isFinite(bikeState.x) ? bikeState.x : 0;
    y = Number.isFinite(bikeState.y) ? bikeState.y : 0;
    z = Number.isFinite(bikeState.z) ? bikeState.z : 0;
  }

  const speedKmh = Number.isFinite(bikeState.speedKmh)
    ? Math.max(0, bikeState.speedKmh)
    : Number.isFinite(bikeState.speed)
      ? Math.max(0, bikeState.speed * 3.6)
      : 0;
  const speed = Number.isFinite(bikeState.speed)
    ? Math.max(0, bikeState.speed)
    : speedKmh / 3.6;

  let vx = 0;
  let vz = 1;
  if (bikeState.velocity) {
    vx = Number.isFinite(bikeState.velocity.x) ? bikeState.velocity.x : 0;
    vz = Number.isFinite(bikeState.velocity.z) ? bikeState.velocity.z : 1;
  } else if (Number.isFinite(bikeState.vx) || Number.isFinite(bikeState.vz)) {
    vx = Number.isFinite(bikeState.vx) ? bikeState.vx : 0;
    vz = Number.isFinite(bikeState.vz) ? bikeState.vz : 1;
  } else if (Number.isFinite(bikeState.heading)) {
    vx = Math.sin(bikeState.heading);
    vz = Math.cos(bikeState.heading);
  } else if (Number.isFinite(bikeState.yaw)) {
    vx = Math.sin(bikeState.yaw);
    vz = Math.cos(bikeState.yaw);
  }

  const vLen = Math.hypot(vx, vz);
  if (vLen > 1e-5) {
    vx /= vLen;
    vz /= vLen;
  } else {
    vx = 0;
    vz = 1;
  }

  target.x = x;
  target.y = y;
  target.z = z;
  target.vx = vx;
  target.vz = vz;
  target.speed = speed;
  target.speedKmh = speedKmh;
  target.valid = true;
  target.active = true;
  return target;
}

/**
 * Binary search for first index in `sortedIndices` where `postZ[idx] >= targetZ`.
 */
function lowerBoundByZ(sortedIndices, postZ, targetZ) {
  let lo = 0;
  let hi = sortedIndices.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (postZ[sortedIndices[mid]] < targetZ) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

export class CourseTapeSystem {
  constructor(THREE, layout, assets, options = {}) {
    if (!THREE) {
      throw new Error('CourseTapeSystem requires the THREE namespace as its first argument.');
    }

    this.THREE = THREE;
    this.layout = layout || { runs: [], posts: [], spans: [], stats: {} };
    this.assets = assets || {};
    this.options = options;

    this.stiffness = Number.isFinite(options.stiffness) ? options.stiffness : DEFAULT_STIFFNESS;
    this.damping = Number.isFinite(options.damping) ? options.damping : DEFAULT_DAMPING;
    this.maxBend = Number.isFinite(options.maxBend) ? options.maxBend : DEFAULT_MAX_BEND;
    this.spatialWindowZ = Number.isFinite(options.spatialWindowZ)
      ? options.spatialWindowZ
      : DEFAULT_SPATIAL_WINDOW_Z;
    this.wakeRadius = Number.isFinite(options.wakeRadius) ? options.wakeRadius : DEFAULT_WAKE_RADIUS;
    this.wakeMinSpeedKmh = Number.isFinite(options.wakeMinSpeedKmh)
      ? options.wakeMinSpeedKmh
      : DEFAULT_WAKE_MIN_SPEED_KMH;
    this.impactRadius = Number.isFinite(options.impactRadius)
      ? options.impactRadius
      : DEFAULT_IMPACT_RADIUS;
    this.windStrength = Number.isFinite(options.windStrength) ? options.windStrength : 1.0;
    this.onTapeTear = typeof options.onTapeTear === 'function' ? options.onTapeTear : null;
    this.getTerrainHeight = typeof options.getTerrainHeight === 'function' ? options.getTerrainHeight : null;

    this.group = new THREE.Group();
    this.group.name = 'AlpineCourseTapeSystem';

    this._time = 0;
    this._tapeShader = null;
    this._uniforms = {
      uTime: { value: 0 },
      uBikePos: { value: new THREE.Vector3(0, -9999, 0) },
      uBikeSpeed: { value: 0 },
      uWindStrength: { value: this.windStrength },
    };

    // Scratch math objects to keep update() allocation-free (60 FPS)
    this._dummyPos = new THREE.Vector3();
    this._dummyScale = new THREE.Vector3();
    this._dummyEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._dummyQuat = new THREE.Quaternion();
    this._dummyMat = new THREE.Matrix4();
    this._bikeStateScratch = {
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vz: 0,
      speed: 0,
      speedKmh: 0,
      valid: false,
      active: false,
    };
    this._distScratch = { t: 0.5, distSq: Infinity };
    this._prevBikeValid = false;
    this._prevBikeX = 0;
    this._prevBikeZ = 0;
    this._activeTornList = [];
    this._tornSpansList = [];
    this._tearCount = 0;
    this._detachedScrapCount = 0;
    this._shadowQuality = 'high';
    this._shadowMaxChunks = 2;
    this._lastShadowGateZ = NaN;

    this._initPoles();
    this._initTapeRibbon();
  }

  _initPoles() {
    const THREE = this.THREE;
    const rawPosts = Array.isArray(this.layout.posts) ? this.layout.posts : [];
    const count = rawPosts.length;
    this.postCount = count;

    // SoA typed arrays for cache-friendly, zero-GC spring physics
    this._postX = new Float32Array(count);
    this._postY = new Float32Array(count);
    this._postZ = new Float32Array(count);
    this._baseRotX = new Float32Array(count);
    this._baseRotY = new Float32Array(count);
    this._baseRotZ = new Float32Array(count);
    this._scaleX = new Float32Array(count);
    this._scaleY = new Float32Array(count);
    this._scaleZ = new Float32Array(count);

    this._bendX = new Float32Array(count);
    this._bendZ = new Float32Array(count);
    this._velX = new Float32Array(count);
    this._velZ = new Float32Array(count);
    this._poleActive = new Uint8Array(count);
    this._activePoleList = [];

    const sortedIndices = new Int32Array(count);

    for (let i = 0; i < count; i++) {
      const p = normalizePost(rawPosts[i]);
      this._postX[i] = p.x;
      this._postY[i] = p.y;
      this._postZ[i] = p.z;
      this._baseRotX[i] = p.baseRotX;
      this._baseRotY[i] = p.baseRotY;
      this._baseRotZ[i] = p.baseRotZ;
      this._scaleX[i] = p.scaleX;
      this._scaleY[i] = p.scaleY;
      this._scaleZ[i] = p.scaleZ;
      sortedIndices[i] = i;
    }

    // Sort indices by Z for O(log N + K) spatial window queries
    sortedIndices.sort((a, b) => this._postZ[a] - this._postZ[b]);
    this._sortedPoleIndices = sortedIndices;

    this.poleMeshes = [];
    this.poleMesh = null;
    this._poleChunkIdx = new Int16Array(count);
    this._poleLocalIdx = new Int32Array(count);
    this._poleChunkDirty = new Uint8Array(0);
    if (count === 0) return;

    const poleGeometry = this.assets.poleGeometry;
    const poleMaterial = this.assets.poleMaterial;
    if (!poleGeometry || !poleMaterial) return;

    const minZ = this._postZ[sortedIndices[0]];
    const maxZ = this._postZ[sortedIndices[count - 1]];
    const totalZ = Math.max(1e-3, maxZ - minZ);
    const targetChunks = clamp(
      Math.ceil(totalZ / POLE_CHUNK_LENGTH_Z),
      1,
      Math.min(MAX_POLE_CHUNKS, count)
    );
    const chunkBuckets = Array.from({ length: targetChunks }, () => []);

    for (let s = 0; s < count; s++) {
      const i = sortedIndices[s];
      const norm = (this._postZ[i] - minZ) / totalZ;
      const c = clamp(Math.floor(norm * targetChunks), 0, targetChunks - 1);
      chunkBuckets[c].push(i);
    }

    for (let b = 0; b < chunkBuckets.length; b++) {
      const bucket = chunkBuckets[b];
      if (bucket.length === 0) continue;

      const chunkIdx = this.poleMeshes.length;
      const mesh = new THREE.InstancedMesh(poleGeometry, poleMaterial, bucket.length);
      mesh.name = `CourseTapeFlexPoles_${chunkIdx}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      let cMinX = Infinity, cMaxX = -Infinity;
      let cMinY = Infinity, cMaxY = -Infinity;
      let cMinZ = Infinity, cMaxZ = -Infinity;

      for (let localIdx = 0; localIdx < bucket.length; localIdx++) {
        const i = bucket[localIdx];
        this._poleChunkIdx[i] = chunkIdx;
        this._poleLocalIdx[i] = localIdx;
        this._writePoleMatrix(i, mesh, localIdx);

        const px = this._postX[i];
        const py = this._postY[i];
        const pz = this._postZ[i];
        if (px < cMinX) cMinX = px;
        if (px > cMaxX) cMaxX = px;
        if (py < cMinY) cMinY = py;
        if (py > cMaxY) cMaxY = py;
        if (pz < cMinZ) cMinZ = pz;
        if (pz > cMaxZ) cMaxZ = pz;
      }
      mesh.instanceMatrix.needsUpdate = true;

      if (typeof mesh.computeBoundingSphere === 'function') {
        mesh.computeBoundingSphere();
        if (mesh.boundingSphere) {
          mesh.boundingSphere.radius += TAPE_BOUND_INFLATE_M;
        }
      } else if (THREE.Sphere && THREE.Vector3) {
        const cx = (cMinX + cMaxX) * 0.5;
        const cy = (cMinY + cMaxY) * 0.5 + 0.6;
        const cz = (cMinZ + cMaxZ) * 0.5;
        const r = Math.hypot(cMaxX - cx, cMaxY - cy + 1.2, cMaxZ - cz) + TAPE_BOUND_INFLATE_M;
        mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), r);
      }

      mesh.frustumCulled = true;
      this.poleMeshes.push(mesh);
      this.group.add(mesh);
    }

    this._poleChunkDirty = new Uint8Array(this.poleMeshes.length);
    this.poleMesh = this.poleMeshes[0] || null;
  }

  _writePoleMatrix(i, mesh = null, localIdx = -1) {
    const targetMesh = mesh || (this.poleMeshes && this.poleMeshes[this._poleChunkIdx[i]]);
    if (!targetMesh) return;
    const slot = localIdx >= 0 ? localIdx : this._poleLocalIdx[i];
    this._dummyPos.set(this._postX[i], this._postY[i] - POLE_EMBED_DEPTH_M, this._postZ[i]);
    // bendX tilts around X (Z deflection), bendZ tilts around Z (-X deflection)
    this._dummyEuler.set(
      this._baseRotX[i] + this._bendZ[i],
      this._baseRotY[i],
      this._baseRotZ[i] - this._bendX[i],
      'YXZ'
    );
    this._dummyQuat.setFromEuler(this._dummyEuler);
    this._dummyScale.set(
      this._scaleX[i] * POLE_HEIGHT_VISUAL_SCALE,
      this._scaleY[i],
      this._scaleZ[i] * POLE_HEIGHT_VISUAL_SCALE
    );
    this._dummyMat.compose(this._dummyPos, this._dummyQuat, this._dummyScale);
    targetMesh.setMatrixAt(slot, this._dummyMat);
  }

  _initTapeRibbon() {
    const THREE = this.THREE;
    const rawSpans = Array.isArray(this.layout.spans) ? this.layout.spans : [];
    const spanCount = rawSpans.length;
    this.spanCount = spanCount;
    this.tapeGeometries = [];
    this.tapeMeshes = [];
    this.tapeGeometry = null;
    this.tapeMaterial = null;
    this.tapeMesh = null;

    if (spanCount === 0) return;

    const tapeTextures = this.assets.tapeTextures || {};
    const cfg = this.assets.tapeMaterialConfig || {};
    const material = new THREE.MeshStandardMaterial({
      color: cfg.color ?? 0xffffff,
      roughness: tapeTextures.roughnessMap ? 1.0 : (Number.isFinite(cfg.roughness) ? cfg.roughness : 0.42),
      metalness: Number.isFinite(cfg.metalness) ? cfg.metalness : 0.04,
      map: tapeTextures.map || null,
      roughnessMap: tapeTextures.roughnessMap || null,
      bumpMap: tapeTextures.bumpMap || null,
      bumpScale: Number.isFinite(cfg.bumpScale) ? cfg.bumpScale : 0.015,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: true,
      alphaTest: Number.isFinite(cfg.alphaTest) ? cfg.alphaTest : 0.05,
    });

    const uniforms = this._uniforms;
    material.customProgramCacheKey = () => 'apex-course-tape-catenary-v9';
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uniforms.uTime;
      shader.uniforms.uBikePos = uniforms.uBikePos;
      shader.uniforms.uBikeSpeed = uniforms.uBikeSpeed;
      shader.uniforms.uWindStrength = uniforms.uWindStrength;
      this._tapeShader = shader;

      shader.vertexShader =
        `
        attribute vec4 aSpanMeta;
        attribute float aRibbonSide;
        attribute vec3 aRibbonAxis;
        uniform float uTime;
        uniform vec3 uBikePos;
        uniform float uBikeSpeed;
        uniform float uWindStrength;
        varying float vTapeCamDist;
        varying vec2 vTapeUv;
        ` + shader.vertexShader;

      // Rotate objectNormal in <beginnormal_vertex> before <defaultnormal_vertex>
      // using Rodrigues' formula around the span tangent (aRibbonAxis) so PBR
      // sunlight glints and shading dynamically ripple with wind twist.
      shader.vertexShader = shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        `
        #include <beginnormal_vertex>
        vTapeUv = uv;
        vec3 ctBaseNormal = objectNormal;
        float ctT = aSpanMeta.x;
        // Torn/Verlet-driven spans set aSpanMeta.x < 0.0 to bypass GPU catenary motion
        float ctIsTorn = ctT < 0.0 ? 1.0 : 0.0;
        float ctTension = clamp(aSpanMeta.y, 0.55, 0.92);
        float ctSag = aSpanMeta.z;
        float ctPhase = aSpanMeta.w;

        // Exact pinning envelope: 0.0 at t=0 and t=1, 1.0 at mid-span (0 for torn spans)
        float ctPin = (1.0 - ctIsTorn) * sin(clamp(ctT, 0.0, 1.0) * 3.14159265359);
        float ctSlack = 1.05 - ctTension;

        // Base world position estimate for spatial bike gust & distance stability
        vec4 ctWorldPos = modelMatrix * vec4(position, 1.0);
        float ctCamDist = length(cameraPosition - ctWorldPos.xyz);
        vTapeCamDist = ctCamDist;
        vec3 ctToBike = ctWorldPos.xyz - uBikePos;
        float ctBikeDist = length(ctToBike);
        float ctWakeMask = smoothstep(${DEFAULT_BIKE_GUST_RADIUS.toFixed(1)}, 0.35, ctBikeDist);
        float ctSpeedFactor = clamp(uBikeSpeed / 65.0, 0.0, 1.8);
        float ctBikeWake = ctWakeMask * ctSpeedFactor * ctPin;

        // Traveling alpine wind wave + high-frequency edge flutter
        float ctWave1 = sin(uTime * 3.1 + ctT * 6.2831853 + ctPhase);
        float ctWave2 = sin(uTime * 7.8 + ctT * 14.0 + ctPhase * 1.73);
        float ctFlutter = sin(uTime * 22.0 + ctT * 28.0 + ctPhase * 2.41);
        float ctGust = 0.5 + 0.5 * sin(uTime * 1.45 + ctPhase * 0.7);

        // Slack-dependent ribbon twist around exact span tangent T (Rodrigues' formula)
        float ctWindTwist = (ctWave1 * 0.24 + ctWave2 * 0.14) * uWindStrength;
        float ctWakeTwist = ctFlutter * ctBikeWake * 0.75;
        float ctTwistAngle = (ctWindTwist + ctWakeTwist) * ctSlack * ctPin;
        vec3 ctAxis = normalize(aRibbonAxis);
        float ctCos = cos(ctTwistAngle);
        float ctSin = sin(ctTwistAngle);

        if (ctIsTorn < 0.5) {
          objectNormal = normalize(
            ctBaseNormal * ctCos +
            cross(ctAxis, ctBaseNormal) * ctSin +
            ctAxis * dot(ctAxis, ctBaseNormal) * (1.0 - ctCos)
          );
        }
        `
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        if (ctIsTorn < 0.5) {
          // Reuse the exact same Rodrigues rotation parameters computed in <beginnormal_vertex>
          vec3 ctEdgeOffset = ctBaseNormal * (aRibbonSide * 0.036);
          vec3 ctTwistVec = (
            ctEdgeOffset * ctCos +
            cross(ctAxis, ctEdgeOffset) * ctSin +
            ctAxis * dot(ctAxis, ctEdgeOffset) * (1.0 - ctCos)
          ) - ctEdgeOffset;

          // Perpendicular displacement from wind + intense bike wake billow
          float ctWindDisp = (ctWave1 * 0.045 + ctWave2 * 0.018) * ctSlack * ctPin * uWindStrength;
          float ctBikeDisp = (ctFlutter * 0.065 + 0.16) * ctBikeWake;
          vec3 ctWakeDir = ctBikeDist > 0.001 ? normalize(vec3(ctToBike.x, 0.18, ctToBike.z)) : ctBaseNormal;

          // Slight dynamic tension-tightening lift during gusts
          float ctLift = ctSag * 0.18 * ctGust * ctPin * uWindStrength;

          // Subtle mid-distance width stability so thin ribbons do not break into sub-pixel arcs
          float ctMidDistBoost = smoothstep(30.0, 76.0, ctCamDist) * (1.0 - smoothstep(88.0, 114.0, ctCamDist));
          vec3 ctWidthRaw = cross(ctBaseNormal, ctAxis);
          float ctWidthLen = length(ctWidthRaw);
          if (ctWidthLen > 1e-4) {
            transformed += (ctWidthRaw / ctWidthLen) * (aRibbonSide * ctMidDistBoost * 0.04);
          }

          transformed += ctBaseNormal * ctWindDisp;
          transformed += ctWakeDir * ctBikeDisp;
          transformed += ctTwistVec;
          transformed.y += ctLift;
        }
        `
      );

      shader.fragmentShader =
        `
        varying float vTapeCamDist;
        varying vec2 vTapeUv;
        ` + shader.fragmentShader;

      // Smoothly fade distant sub-pixel ribbons into fog between 92m..114m instead of hard discard pop
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        `
        #include <clipping_planes_fragment>
        `
      );

      // On backfaces, render clean unprinted Cyber-Rose/off-white diagonal racing-tape vinyl backing
      // matching front-face saturation, stripe density (8 cycles), and dark graphite border edges.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        #include <map_fragment>
        if (!gl_FrontFacing) {
          float ctCoord = vTapeUv.x * 8.0 + vTapeUv.y * 0.59375;
          float ctFw = max(fwidth(ctCoord), 1e-4);
          float ctAa = ctFw * 0.5;
          // Cyber-Rose band occupies [2/64, 30/64] (center 0.25, half-width 0.21875)
          float ctBandDist = abs(fract(ctCoord - 0.25 + 0.5) - 0.5);
          float ctBackStripe = 1.0 - smoothstep(0.21875 - ctAa, 0.21875 + ctAa, ctBandDist);
          // Leading/trailing dark graphite micro-stripes flanking the magenta band
          float ctLeadDist = abs(fract(ctCoord - 0.0078 + 0.5) - 0.5);
          float ctTrailDist = abs(fract(ctCoord - 0.4922 + 0.5) - 0.5);
          float ctMicro = max(
            1.0 - smoothstep(0.039 - ctAa, 0.039 + ctAa, ctLeadDist),
            1.0 - smoothstep(0.024 - ctAa, 0.024 + ctAa, ctTrailDist)
          );
          // Dark graphite top/bottom border edges matching front face
          float ctBorder = 1.0 - smoothstep(0.02, 0.06, min(vTapeUv.y, 1.0 - vTapeUv.y));
          vec3 ctBaseCol = vec3(0.81, 0.82, 0.84);       // #cfd0d6 muted vinyl
          vec3 ctRoseCol = vec3(0.941, 0.227, 0.557);    // #f03a8e Cyber-Rose magenta
          vec3 ctGraphCol = vec3(0.118, 0.102, 0.141);   // #1e1a24 dark graphite
          diffuseColor.rgb = mix(ctBaseCol, ctRoseCol, ctBackStripe);
          diffuseColor.rgb = mix(diffuseColor.rgb, ctGraphCol, max(ctMicro, ctBorder));
        }
        diffuseColor.a *= (1.0 - smoothstep(92.0, 114.0, vTapeCamDist));
        `
      );

      // Subtle vinyl translucency / ambient bounce floor so backfaces & edges never go pitch-black
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `
        #include <emissivemap_fragment>
        float ctBounce = gl_FrontFacing ? 0.012 : 0.018;
        totalEmissiveRadiance += diffuseColor.rgb * ctBounce;
        `
      );

      // Softly fade distant ribbon contrast toward fog/sky haze between 92m..114m
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        float ctFarFade = smoothstep(92.0, 114.0, vTapeCamDist);
        #ifdef USE_FOG
          outgoingLight = mix(outgoingLight, fogColor, ctFarFade);
        #else
          outgoingLight = mix(outgoingLight, vec3(0.84, 0.86, 0.90), ctFarFade);
        #endif
        #include <opaque_fragment>
        `
      );
    };

    // Pre-allocated SoA typed arrays for zero-GC per-span tearing & Verlet physics
    this._spanTorn = new Uint8Array(spanCount);
    this._spanActiveFlag = new Uint8Array(spanCount);
    this._spanTearT = new Float32Array(spanCount);
    this._spanTearAge = new Float32Array(spanCount);
    this._spanTearDirX = new Float32Array(spanCount);
    this._spanTearDirZ = new Float32Array(spanCount);
    this._spanTearK = new Int16Array(spanCount);
    this._spanVerlet = new Array(spanCount).fill(null);
    this._spanPoleAIdx = new Int32Array(spanCount);
    this._spanPoleAIdx.fill(-1);
    this._spanPoleBIdx = new Int32Array(spanCount);
    this._spanPoleBIdx.fill(-1);

    this._spanChunkIdx = new Int16Array(spanCount);
    this._spanVertOffset = new Int32Array(spanCount);
    this._spanVertCount = new Int32Array(spanCount);
    this._spanIndexOffset = new Int32Array(spanCount);

    this._spanAX = new Float32Array(spanCount);
    this._spanAY = new Float32Array(spanCount);
    this._spanAZ = new Float32Array(spanCount);
    this._spanBX = new Float32Array(spanCount);
    this._spanBY = new Float32Array(spanCount);
    this._spanBZ = new Float32Array(spanCount);
    this._spanLen = new Float32Array(spanCount);
    this._spanWidth = new Float32Array(spanCount);
    this._spanMinZ = new Float32Array(spanCount);
    this._spanMaxZ = new Float32Array(spanCount);
    this._spanMinY = new Float32Array(spanCount);
    this._spanMaxY = new Float32Array(spanCount);
    this._spanNX = new Float32Array(spanCount);
    this._spanNY = new Float32Array(spanCount);
    this._spanNZ = new Float32Array(spanCount);
    this._spanSagDepth = new Float32Array(spanCount);
    this._spanPhase = new Float32Array(spanCount);
    this._sortedSpanIndices = new Int32Array(spanCount);
    this._chunkBasePositions = [];
    this._chunkBaseNormals = [];
    this._chunkBaseSpanMeta = [];
    this._chunkPosAttrs = [];
    this._chunkNormalAttrs = [];
    this._chunkSpanMetaAttrs = [];
    this._chunkIdxAttrs = [];
    this._maxSpanZLen = 0;

    // Normalize spans and find Z bounds for chunk partitioning
    const normalizedSpans = new Array(spanCount);
    let minZ = Infinity;
    for (let s = 0; s < spanCount; s++) {
      const span = normalizeSpan(rawSpans[s], s);
      normalizedSpans[s] = span;
      const midZ = (span.az + span.bz) * 0.5;
      if (midZ < minZ) minZ = midZ;

      this._spanAX[s] = span.ax;
      this._spanAY[s] = span.ay;
      this._spanAZ[s] = span.az;
      this._spanBX[s] = span.bx;
      this._spanBY[s] = span.by;
      this._spanBZ[s] = span.bz;
      this._spanWidth[s] = span.width;
      const sMinZ = span.az < span.bz ? span.az : span.bz;
      const sMaxZ = span.az > span.bz ? span.az : span.bz;
      this._spanMinZ[s] = sMinZ;
      this._spanMaxZ[s] = sMaxZ;
      const spanZLen = sMaxZ - sMinZ;
      if (spanZLen > this._maxSpanZLen) this._maxSpanZLen = spanZLen;
      this._spanMinY[s] = (span.ay < span.by ? span.ay : span.by) - span.sagDepth;
      this._spanMaxY[s] = span.ay > span.by ? span.ay : span.by;
      this._spanSagDepth[s] = span.sagDepth;
      this._spanPhase[s] = span.phaseOffset;
      this._sortedSpanIndices[s] = s;

      // Bind endpoints to nearest flex pole within 0.35m for live pinned-node flex
      if (this.postCount > 0 && this._sortedPoleIndices) {
        this._spanPoleAIdx[s] = this._findNearestPole(span.ax, span.az, 0.35);
        this._spanPoleBIdx[s] = this._findNearestPole(span.bx, span.bz, 0.35);
      }
    }

    // Sort span indices by minZ for exact O(log N + K) spatial collision checks
    this._sortedSpanIndices.sort((a, b) => this._spanMinZ[a] - this._spanMinZ[b]);

    // Link paired upper/lower dual-tape spans sharing the same XZ endpoints (within 0.3m)
    this._spanPairIdx = new Int32Array(spanCount);
    this._spanPairIdx.fill(-1);
    for (let i = 0; i < spanCount; i++) {
      const si = this._sortedSpanIndices[i];
      if (this._spanPairIdx[si] !== -1) continue;
      const ax1 = this._spanAX[si];
      const az1 = this._spanAZ[si];
      const bx1 = this._spanBX[si];
      const bz1 = this._spanBZ[si];
      const minZi = this._spanMinZ[si];
      for (let j = i + 1; j < spanCount; j++) {
        const sj = this._sortedSpanIndices[j];
        if (this._spanMinZ[sj] > minZi + 0.35) break;
        if (this._spanPairIdx[sj] !== -1) continue;
        const ax2 = this._spanAX[sj];
        const az2 = this._spanAZ[sj];
        const bx2 = this._spanBX[sj];
        const bz2 = this._spanBZ[sj];
        const sameOrder =
          (ax1 - ax2) * (ax1 - ax2) + (az1 - az2) * (az1 - az2) <= TEAR_PAIR_MATCH_DIST_SQ &&
          (bx1 - bx2) * (bx1 - bx2) + (bz1 - bz2) * (bz1 - bz2) <= TEAR_PAIR_MATCH_DIST_SQ;
        const revOrder =
          (ax1 - bx2) * (ax1 - bx2) + (az1 - bz2) * (az1 - bz2) <= TEAR_PAIR_MATCH_DIST_SQ &&
          (bx1 - ax2) * (bx1 - ax2) + (bz1 - az2) * (bz1 - az2) <= TEAR_PAIR_MATCH_DIST_SQ;
        if (sameOrder || revOrder) {
          this._spanPairIdx[si] = sj;
          this._spanPairIdx[sj] = si;
          break;
        }
      }
    }

    // Partition spans into Z-chunks of TAPE_CHUNK_LENGTH_Z (90m)
    const chunkMap = new Map();
    for (let s = 0; s < spanCount; s++) {
      const span = normalizedSpans[s];
      const midZ = (span.az + span.bz) * 0.5;
      const chunkKey = Math.floor((midZ - minZ) / TAPE_CHUNK_LENGTH_Z);
      let bucket = chunkMap.get(chunkKey);
      if (!bucket) {
        bucket = [];
        chunkMap.set(chunkKey, bucket);
      }
      bucket.push({ span, spanIdx: s });
    }

    const sortedChunkKeys = Array.from(chunkMap.keys()).sort((a, b) => a - b);
    const segments = RIBBON_SEGMENTS;
    const vertsPerSpan = (segments + 1) * 2; // 22 vertices per span
    const indicesPerSpan = segments * 6; // 20 triangles = 60 indices per span
    const worldUpX = 0;
    const worldUpY = 1;
    const worldUpZ = 0;

    for (let c = 0; c < sortedChunkKeys.length; c++) {
      const chunkEntries = chunkMap.get(sortedChunkKeys[c]);
      const chunkSpanCount = chunkEntries.length;
      if (chunkSpanCount === 0) continue;

      const chunkIdx = this.tapeMeshes.length;
      const totalVerts = chunkSpanCount * vertsPerSpan;
      const totalIndices = chunkSpanCount * indicesPerSpan;

      const positions = new Float32Array(totalVerts * 3);
      const normals = new Float32Array(totalVerts * 3);
      const uvs = new Float32Array(totalVerts * 2);
      const spanMeta = new Float32Array(totalVerts * 4); // (t, tension, sagDepth, phaseOffset)
      const ribbonSide = new Float32Array(totalVerts); // -0.5 bottom, +0.5 top
      const ribbonAxis = new Float32Array(totalVerts * 3); // span tangent T
      const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

      let vCursor = 0;
      let iCursor = 0;

      for (let s = 0; s < chunkSpanCount; s++) {
        const entry = chunkEntries[s];
        const span = entry.span;
        const spanIdx = entry.spanIdx;
        const baseVertex = vCursor;

        this._spanChunkIdx[spanIdx] = chunkIdx;
        this._spanVertOffset[spanIdx] = baseVertex;
        this._spanVertCount[spanIdx] = vertsPerSpan;
        this._spanIndexOffset[spanIdx] = iCursor;

        // Exact 3D span tangent T = normalize(B - A)
        const dx = span.bx - span.ax;
        const dy = span.by - span.ay;
        const dz = span.bz - span.az;
        const spanLen = Math.hypot(dx, dy, dz);
        this._spanLen[spanIdx] = spanLen;
        const invLen = spanLen > 1e-6 ? 1.0 / spanLen : 0;

        const tx = spanLen > 1e-6 ? dx * invLen : 0;
        const ty = spanLen > 1e-6 ? dy * invLen : 0;
        const tz = spanLen > 1e-6 ? dz * invLen : 1;

        // Ribbon vertical axis U = normalize(worldUp - T * dot(worldUp, T))
        let refX = worldUpX;
        let refY = worldUpY;
        let refZ = worldUpZ;
        let dotUpT = refX * tx + refY * ty + refZ * tz;
        if (Math.abs(dotUpT) > 0.99) {
          refX = 1;
          refY = 0;
          refZ = 0;
          dotUpT = refX * tx + refY * ty + refZ * tz;
        }
        let ux = refX - tx * dotUpT;
        let uy = refY - ty * dotUpT;
        let uz = refZ - tz * dotUpT;
        const uLen = Math.hypot(ux, uy, uz);
        if (uLen > 1e-6) {
          ux /= uLen;
          uy /= uLen;
          uz /= uLen;
        } else {
          ux = 0;
          uy = 1;
          uz = 0;
        }

        // Ribbon outward normal N = normalize(cross(T, U))
        let nx = ty * uz - tz * uy;
        let ny = tz * ux - tx * uz;
        let nz = tx * uy - ty * ux;
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen > 1e-6) {
          nx /= nLen;
          ny /= nLen;
          nz /= nLen;
        } else {
          nx = 1;
          ny = 0;
          nz = 0;
        }

        this._spanNX[spanIdx] = nx;
        this._spanNY[spanIdx] = ny;
        this._spanNZ[spanIdx] = nz;

        // Texture tiling along span length
        const uvSpanScale = spanLen > 0.01 ? Math.max(1.0, spanLen * 0.45) : 1.0;

        for (let k = 0; k <= segments; k++) {
          const t = k / segments;
          // Exact catenary sag: 0 at t=0 and t=1, exact sagDepth at t=0.5
          const sag = 4.0 * t * (1.0 - t) * span.sagDepth;

          const cx = span.ax + dx * t;
          const cy = span.ay + dy * t - sag;
          const cz = span.az + dz * t;

          // Two vertices per longitudinal station: bottom (-0.5) and top (+0.5)
          for (let row = 0; row < 2; row++) {
            const side = row === 0 ? -0.5 : 0.5;
            const offset = side * span.width;

            const p3 = vCursor * 3;
            positions[p3] = cx + ux * offset;
            positions[p3 + 1] = cy + uy * offset;
            positions[p3 + 2] = cz + uz * offset;

            normals[p3] = nx;
            normals[p3 + 1] = ny;
            normals[p3 + 2] = nz;

            ribbonAxis[p3] = tx;
            ribbonAxis[p3 + 1] = ty;
            ribbonAxis[p3 + 2] = tz;

            const p2 = vCursor * 2;
            uvs[p2] = t * uvSpanScale;
            uvs[p2 + 1] = row === 0 ? 0.0 : 1.0;

            const p4 = vCursor * 4;
            spanMeta[p4] = t;
            spanMeta[p4 + 1] = span.tension;
            spanMeta[p4 + 2] = span.sagDepth;
            spanMeta[p4 + 3] = span.phaseOffset;

            ribbonSide[vCursor] = side;
            vCursor++;
          }
        }

        // 2 triangles per segment (20 triangles per span)
        for (let k = 0; k < segments; k++) {
          const a = baseVertex + k * 2;
          const b = a + 1;
          const cIdx = a + 2;
          const d = a + 3;

          indices[iCursor++] = a;
          indices[iCursor++] = cIdx;
          indices[iCursor++] = b;

          indices[iCursor++] = b;
          indices[iCursor++] = cIdx;
          indices[iCursor++] = d;
        }
      }

      const posAttr = new THREE.BufferAttribute(positions, 3);
      const normAttr = new THREE.BufferAttribute(normals, 3);
      const spanMetaAttr = new THREE.BufferAttribute(spanMeta, 4);
      const idxAttr = new THREE.BufferAttribute(indices, 1);
      const basePositions = new Float32Array(positions);
      const baseNormals = new Float32Array(normals);
      const baseSpanMeta = new Float32Array(spanMeta);

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', posAttr);
      geometry.setAttribute('normal', normAttr);
      geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geometry.setAttribute('aSpanMeta', spanMetaAttr);
      geometry.setAttribute('aRibbonSide', new THREE.BufferAttribute(ribbonSide, 1));
      geometry.setAttribute('aRibbonAxis', new THREE.BufferAttribute(ribbonAxis, 3));
      geometry.setIndex(idxAttr);
      if (typeof geometry.computeBoundingSphere === 'function') {
        geometry.computeBoundingSphere();
        if (geometry.boundingSphere) {
          geometry.boundingSphere.radius += TAPE_BOUND_INFLATE_M;
        }
      }

      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `CourseTapeCatenaryRibbon_${chunkIdx}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = true;

      this._chunkBasePositions.push(basePositions);
      this._chunkBaseNormals.push(baseNormals);
      this._chunkBaseSpanMeta.push(baseSpanMeta);
      this._chunkPosAttrs.push(posAttr);
      this._chunkNormalAttrs.push(normAttr);
      this._chunkSpanMetaAttrs.push(spanMetaAttr);
      this._chunkIdxAttrs.push(idxAttr);
      this.tapeGeometries.push(geometry);
      this.tapeMeshes.push(mesh);
      this.group.add(mesh);
    }

    this.tapeMaterial = material;
    this.tapeGeometry = this.tapeGeometries[0] || null;
    this.tapeMesh = this.tapeMeshes[0] || null;
  }

  _findNearestPole(x, z, maxDist) {
    const startIdx = lowerBoundByZ(this._sortedPoleIndices, this._postZ, z - maxDist);
    const maxZ = z + maxDist;
    const maxDistSq = maxDist * maxDist;
    let bestIdx = -1;
    let bestDistSq = maxDistSq;
    for (let s = startIdx; s < this.postCount; s++) {
      const i = this._sortedPoleIndices[s];
      const pz = this._postZ[i];
      if (pz > maxZ) break;
      const dx = this._postX[i] - x;
      const dz = pz - z;
      const dSq = dx * dx + dz * dz;
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  _getGroundHeight(s, x, z) {
    if (this.getTerrainHeight && Number.isFinite(x) && Number.isFinite(z)) {
      const h = this.getTerrainHeight(x, z);
      if (Number.isFinite(h)) return h;
    }
    return Number.isFinite(this._spanAY[s]) && Number.isFinite(this._spanBY[s])
      ? Math.min(this._spanAY[s], this._spanBY[s]) - 0.85
      : 0;
  }

  _collapseSpanQuad(s, k) {
    const chunkIdx = this._spanChunkIdx[s];
    const idxAttr = this._chunkIdxAttrs[chunkIdx];
    if (!idxAttr || !idxAttr.array) return;
    const baseVertex = this._spanVertOffset[s];
    const idxBase = this._spanIndexOffset[s] + k * 6;
    const a = baseVertex + k * 2;
    const idxArr = idxAttr.array;
    idxArr[idxBase] = a;
    idxArr[idxBase + 1] = a;
    idxArr[idxBase + 2] = a;
    idxArr[idxBase + 3] = a;
    idxArr[idxBase + 4] = a;
    idxArr[idxBase + 5] = a;
    markAttrDirtyRange(idxAttr, idxBase, 6);
  }

  _restoreSpanQuad(s, k) {
    const chunkIdx = this._spanChunkIdx[s];
    const idxAttr = this._chunkIdxAttrs[chunkIdx];
    if (!idxAttr || !idxAttr.array) return;
    const baseVertex = this._spanVertOffset[s];
    const idxBase = this._spanIndexOffset[s] + k * 6;
    const a = baseVertex + k * 2;
    const b = a + 1;
    const cIdx = a + 2;
    const d = a + 3;
    const idxArr = idxAttr.array;
    idxArr[idxBase] = a;
    idxArr[idxBase + 1] = cIdx;
    idxArr[idxBase + 2] = b;
    idxArr[idxBase + 3] = b;
    idxArr[idxBase + 4] = cIdx;
    idxArr[idxBase + 5] = d;
    markAttrDirtyRange(idxAttr, idxBase, 6);
  }

  _createVerletState(s) {
    const N = VERLET_NODE_COUNT;
    const px = new Float32Array(N);
    const py = new Float32Array(N);
    const pz = new Float32Array(N);
    const ox = new Float32Array(N);
    const oy = new Float32Array(N);
    const oz = new Float32Array(N);
    const grounded = new Uint8Array(N);
    const brokenSeg = new Uint8Array(RIBBON_SEGMENTS);
    const pinned = new Uint8Array(N);

    pinned[0] = 1;
    pinned[N - 1] = 1;

    const chunkIdx = this._spanChunkIdx[s];
    const basePos = this._chunkBasePositions[chunkIdx];
    const baseVertex = this._spanVertOffset[s];

    let liveMinZ = Infinity;
    let liveMaxZ = -Infinity;

    for (let k = 0; k < N; k++) {
      if (basePos) {
        const v0 = (baseVertex + k * 2) * 3;
        const v1 = v0 + 3;
        px[k] = (basePos[v0] + basePos[v1]) * 0.5;
        py[k] = (basePos[v0 + 1] + basePos[v1 + 1]) * 0.5;
        pz[k] = (basePos[v0 + 2] + basePos[v1 + 2]) * 0.5;
      } else {
        const t = k / RIBBON_SEGMENTS;
        const sag = 4.0 * t * (1.0 - t) * this._spanSagDepth[s];
        px[k] = this._spanAX[s] + (this._spanBX[s] - this._spanAX[s]) * t;
        py[k] = this._spanAY[s] + (this._spanBY[s] - this._spanAY[s]) * t - sag;
        pz[k] = this._spanAZ[s] + (this._spanBZ[s] - this._spanAZ[s]) * t;
      }
      ox[k] = px[k];
      oy[k] = py[k];
      oz[k] = pz[k];
      if (pz[k] < liveMinZ) liveMinZ = pz[k];
      if (pz[k] > liveMaxZ) liveMaxZ = pz[k];
    }

    const spanLen = this._spanLen[s];
    const restLen = spanLen > 1e-6 ? spanLen / RIBBON_SEGMENTS : 0.1;
    const halfWidth = Math.max(VERLET_MIN_HALF_WIDTH, this._spanWidth[s] * 0.5);

    const state = {
      px,
      py,
      pz,
      ox,
      oy,
      oz,
      grounded,
      brokenSeg,
      pinned,
      cuts: [],
      restLen,
      halfWidth,
      sleepTimer: 0,
      detachedCount: 0,
      liveMinZ: liveMinZ <= liveMaxZ ? liveMinZ : this._spanMinZ[s],
      liveMaxZ: liveMinZ <= liveMaxZ ? liveMaxZ : this._spanMaxZ[s],
      poleAIdx: this._spanPoleAIdx[s],
      poleBIdx: this._spanPoleBIdx[s],
    };

    this._spanVerlet[s] = state;
    return state;
  }

  _recomputeDetachedCount(state) {
    const brokenSeg = state.brokenSeg;
    let count = 0;
    let runStart = 0;
    for (let k = 0; k < RIBBON_SEGMENTS; k++) {
      if (brokenSeg[k]) {
        const runEnd = k;
        // Detached visible scrap: not connected to pole A (0) or pole B (RIBBON_SEGMENTS)
        if (runStart > 0 && runEnd < RIBBON_SEGMENTS && runEnd > runStart) {
          count++;
        }
        runStart = k + 1;
      }
    }
    const prevCount = state.detachedCount;
    state.detachedCount = count;
    this._detachedScrapCount += count - prevCount;
  }

  _syncPinnedEndpoints(s, state) {
    const N = VERLET_NODE_COUNT;
    let ax = this._spanAX[s];
    let ay = this._spanAY[s];
    let az = this._spanAZ[s];
    const pA = state.poleAIdx;
    if (pA >= 0 && this._bendX) {
      const hA = Math.max(0, ay - this._postY[pA]);
      const bxA = this._bendX[pA];
      const bzA = this._bendZ[pA];
      ax += Math.sin(bxA) * hA;
      az += Math.sin(bzA) * hA;
      ay += (Math.cos(Math.hypot(bxA, bzA)) - 1.0) * hA;
    }

    let bx = this._spanBX[s];
    let by = this._spanBY[s];
    let bz = this._spanBZ[s];
    const pB = state.poleBIdx;
    if (pB >= 0 && this._bendX) {
      const hB = Math.max(0, by - this._postY[pB]);
      const bxB = this._bendX[pB];
      const bzB = this._bendZ[pB];
      bx += Math.sin(bxB) * hB;
      bz += Math.sin(bzB) * hB;
      by += (Math.cos(Math.hypot(bxB, bzB)) - 1.0) * hB;
    }

    if (state.pinned[0]) {
      state.px[0] = ax;
      state.py[0] = ay;
      state.pz[0] = az;
      state.ox[0] = ax;
      state.oy[0] = ay;
      state.oz[0] = az;
    }
    if (state.pinned[N - 1]) {
      state.px[N - 1] = bx;
      state.py[N - 1] = by;
      state.pz[N - 1] = bz;
      state.ox[N - 1] = bx;
      state.oy[N - 1] = by;
      state.oz[N - 1] = bz;
    }
  }

  _applyVerletImpulseAroundCut(s, state, cutK, dirX, dirZ, speedKmh) {
    const N = VERLET_NODE_COUNT;
    const speedNorm = clamp(speedKmh / 45.0, 0.35, 1.8);
    const impulseDt = 1.0 / 60.0;
    const pushBase = (2.6 + speedNorm * 2.8) * impulseDt;
    const liftBase = (1.1 + speedNorm * 0.9) * impulseDt;

    const spanLen = this._spanLen[s];
    const invLen = spanLen > 1e-6 ? 1.0 / spanLen : 0;
    const spanTX = spanLen > 1e-6 ? (this._spanBX[s] - this._spanAX[s]) * invLen : 1;
    const spanTZ = spanLen > 1e-6 ? (this._spanBZ[s] - this._spanAZ[s]) * invLen : 0;

    // Push nodes on both sides of the severed link forward with the bike + slight outward snap
    for (let i = 0; i < N; i++) {
      if (state.pinned[i]) continue;
      const distNodes = i <= cutK ? cutK - i : i - (cutK + 1);
      if (distNodes > 4) continue;
      const falloff = Math.exp(-distNodes * 0.65);
      const recoilSign = i <= cutK ? -1.0 : 1.0;
      const recoil = 0.65 * impulseDt * falloff * recoilSign;
      // Verlet velocity is (p - o); subtracting from o imparts positive velocity
      state.ox[i] -= dirX * pushBase * falloff + spanTX * recoil;
      state.oy[i] -= liftBase * falloff;
      state.oz[i] -= dirZ * pushBase * falloff + spanTZ * recoil;
      state.grounded[i] = 0;
    }
  }

  _activateTornSpan(s) {
    if (!this._spanActiveFlag[s]) {
      this._spanActiveFlag[s] = 1;
      this._activeTornList.push(s);
    }
  }

  _tearSpan(s, tearT, dirX, dirZ, speedKmh, tearCallback, skipPair = false) {
    if (this._spanTorn[s]) return;

    const clampedT = clamp(tearT, TEAR_T_MIN, TEAR_T_MAX);
    // Keep tearK in [1, RIBBON_SEGMENTS - 2] so both left and right halves retain >= 1 visible quad.
    const tearK = clamp(Math.round(clampedT * RIBBON_SEGMENTS), 1, RIBBON_SEGMENTS - 2);

    this._spanTorn[s] = 1;
    this._spanTearT[s] = clampedT;
    this._spanTearAge[s] = 0;
    this._spanTearDirX[s] = dirX;
    this._spanTearDirZ[s] = dirZ;
    this._spanTearK[s] = tearK;
    this._tornSpansList.push(s);
    this._activateTornSpan(s);
    this._tearCount++;

    const state = this._createVerletState(s);
    state.brokenSeg[tearK] = 1;
    state.cuts.push(tearK);
    state.sleepTimer = 0;
    this._recomputeDetachedCount(state);

    // Zero out the 6 indices of the single bridging quad at segment k = tearK
    // so the ribbon splits cleanly with zero stretched triangles across the gap.
    this._collapseSpanQuad(s, tearK);

    // Apply initial velocity impulse from bike pass
    this._applyVerletImpulseAroundCut(s, state, tearK, dirX, dirZ, speedKmh);

    // Step one quick frame so the cut snaps open visibly right away
    this._stepVerletSpan(s, 0.016, null);
    this._writeVerletRibbonGeometry(s, state);

    if (!skipPair && typeof tearCallback === 'function') {
      const sag = 4.0 * clampedT * (1.0 - clampedT) * this._spanSagDepth[s];
      const hitX = this._spanAX[s] + (this._spanBX[s] - this._spanAX[s]) * clampedT;
      const hitY = this._spanAY[s] + (this._spanBY[s] - this._spanAY[s]) * clampedT - sag;
      const hitZ = this._spanAZ[s] + (this._spanBZ[s] - this._spanAZ[s]) * clampedT;
      tearCallback(hitX, hitY, hitZ, speedKmh);
    }

    // Tear paired upper/lower dual-tape ribbon simultaneously for an unmistakable gap
    if (!skipPair && this._spanPairIdx) {
      const pairIdx = this._spanPairIdx[s];
      if (pairIdx >= 0 && !this._spanTorn[pairIdx]) {
        const ax1 = this._spanAX[s];
        const az1 = this._spanAZ[s];
        const ax2 = this._spanAX[pairIdx];
        const az2 = this._spanAZ[pairIdx];
        const distSame = (ax1 - ax2) * (ax1 - ax2) + (az1 - az2) * (az1 - az2);
        const pairT = distSame <= TEAR_PAIR_MATCH_DIST_SQ ? clampedT : 1.0 - clampedT;
        this._tearSpan(pairIdx, pairT, dirX, dirZ, speedKmh, null, true);
      }
    }
  }

  _applyMultiTear(s, cutK, dirX, dirZ, speedKmh, tearCallback, skipPair = false) {
    const state = this._spanVerlet[s];
    if (!state || state.brokenSeg[cutK]) return;

    state.brokenSeg[cutK] = 1;
    state.cuts.push(cutK);
    state.sleepTimer = 0;
    this._spanTearDirX[s] = dirX;
    this._spanTearDirZ[s] = dirZ;
    this._tearCount++;
    this._recomputeDetachedCount(state);
    this._activateTornSpan(s);

    this._collapseSpanQuad(s, cutK);
    this._applyVerletImpulseAroundCut(s, state, cutK, dirX, dirZ, speedKmh);
    this._writeVerletRibbonGeometry(s, state);

    if (!skipPair && typeof tearCallback === 'function') {
      const hitX = (state.px[cutK] + state.px[cutK + 1]) * 0.5;
      const hitY = (state.py[cutK] + state.py[cutK + 1]) * 0.5;
      const hitZ = (state.pz[cutK] + state.pz[cutK + 1]) * 0.5;
      tearCallback(hitX, hitY, hitZ, speedKmh);
    }

    // When a second pass cuts an already-torn ribbon, also check its paired upper/lower ribbon
    if (!skipPair && this._spanPairIdx) {
      const pairIdx = this._spanPairIdx[s];
      if (pairIdx >= 0) {
        const pairState = this._spanVerlet[pairIdx];
        if (pairState) {
          const ax1 = this._spanAX[s];
          const az1 = this._spanAZ[s];
          const ax2 = this._spanAX[pairIdx];
          const az2 = this._spanAZ[pairIdx];
          const distSame = (ax1 - ax2) * (ax1 - ax2) + (az1 - az2) * (az1 - az2);
          const pairCutK =
            distSame <= TEAR_PAIR_MATCH_DIST_SQ ? cutK : (RIBBON_SEGMENTS - 1 - cutK);

          if (pairCutK >= 0 && pairCutK < RIBBON_SEGMENTS && !pairState.brokenSeg[pairCutK]) {
            const cutY = (state.py[cutK] + state.py[cutK + 1]) * 0.5;
            const pairY = (pairState.py[pairCutK] + pairState.py[pairCutK + 1]) * 0.5;
            if (Math.abs(pairY - cutY) <= TEAR_PAIR_MULTI_HEIGHT_TOL) {
              this._applyMultiTear(pairIdx, pairCutK, dirX, dirZ, speedKmh, null, true);
            }
          }
        }
      }
    }
  }

  _stepVerletSpan(s, rawDt, bike) {
    const state = this._spanVerlet[s];
    if (!state) return false;

    const clampedDt = Math.min(rawDt, VERLET_MAX_DT);
    if (clampedDt <= 0) return true;

    const substeps = clampedDt > VERLET_SUBSTEP_THRESHOLD ? 2 : 1;
    const subDt = clampedDt / substeps;
    const subDtSq = subDt * subDt;
    const dragAir = Math.pow(VERLET_AIR_DRAG, subDt * 60.0);
    const dragGround = Math.pow(VERLET_GROUND_FRICTION, subDt * 60.0);

    const N = VERLET_NODE_COUNT;
    const px = state.px;
    const py = state.py;
    const pz = state.pz;
    const ox = state.ox;
    const oy = state.oy;
    const oz = state.oz;
    const grounded = state.grounded;
    const brokenSeg = state.brokenSeg;
    const pinned = state.pinned;
    const restLen = state.restLen;

    const phase = this._spanPhase[s];
    const windDirX = this._spanNX[s];
    const windDirZ = this._spanNZ[s];
    const windStrength = this.windStrength;
    const bikeActive = Boolean(bike && bike.valid && bike.speedKmh > 1.0);
    const isLowSpeedBike = Boolean(bike && bike.valid && bike.speed < VERLET_LOW_SPEED_MS);
    const maxLowSpeedLen = restLen * VERLET_LOW_SPEED_MAX_STRETCH;
    let maxMoveSq = 0;
    let bikeNear = false;
    let hasLowSpeedContact = false;
    let liveMinZ = Infinity;
    let liveMaxZ = -Infinity;

    for (let step = 0; step < substeps; step++) {
      this._syncPinnedEndpoints(s, state);

      // 1. Verlet integration with gravity, alpine wind flutter, drag & ground friction
      for (let i = 0; i < N; i++) {
        if (pinned[i]) continue;

        const isGrounded = grounded[i] === 1;
        const drag = isGrounded ? dragGround : dragAir;

        let vx = (px[i] - ox[i]) * drag;
        let vy = (py[i] - oy[i]) * drag;
        let vz = (pz[i] - oz[i]) * drag;

        ox[i] = px[i];
        oy[i] = py[i];
        oz[i] = pz[i];

        const isCutTip =
          (i > 0 && brokenSeg[i - 1]) || (i < RIBBON_SEGMENTS && brokenSeg[i]);
        const windScale = isGrounded ? 0.06 : isCutTip ? 0.7 : 1.0;
        const wave = Math.sin(this._time * 3.8 + i * 0.85 + phase);
        const flutter = Math.sin(this._time * 14.5 + i * 1.9 + phase * 1.7);
        const windF = (0.55 + 0.65 * wave + 0.45 * flutter) * windStrength * windScale;

        const ax = windDirX * windF;
        const ay = !isGrounded && isCutTip ? VERLET_GRAVITY * 1.28 : VERLET_GRAVITY;
        const az = windDirZ * windF;

        px[i] += vx + ax * subDtSq;
        py[i] += vy + ay * subDtSq;
        pz[i] += vz + az * subDtSq;
      }

      // 2. Smooth bike wake push (and low-speed drape/damping) for already-torn ribbons within 1.6m
      if (bikeActive || isLowSpeedBike) {
        const wakeScale = clamp(bike.speedKmh / 45.0, 0.25, 1.8) * subDt * 0.9;
        for (let i = 0; i < N; i++) {
          if (pinned[i]) continue;
          const dx = px[i] - bike.x;
          const dz = pz[i] - bike.z;
          const distSq = dx * dx + dz * dz;
          if (distSq >= VERLET_WAKE_RADIUS_SQ) continue;
          if (Math.abs(py[i] - bike.y) > 1.85) continue;

          if (isLowSpeedBike) {
            hasLowSpeedContact = true;
            // Stronger velocity damping on low-speed bike contact so tape drapes gently
            ox[i] = px[i] - (px[i] - ox[i]) * VERLET_LOW_SPEED_CONTACT_DAMP;
            oy[i] = py[i] - (py[i] - oy[i]) * VERLET_LOW_SPEED_CONTACT_DAMP;
            oz[i] = pz[i] - (pz[i] - oz[i]) * VERLET_LOW_SPEED_CONTACT_DAMP;
          }

          if (bikeActive) {
            bikeNear = true;
            const dist = Math.sqrt(distSq);
            const falloff = 1.0 - dist / VERLET_WAKE_RADIUS;
            const invDist = dist > 1e-4 ? 1.0 / dist : 0;
            const outX = dist > 1e-4 ? dx * invDist : bike.vx;
            const outZ = dist > 1e-4 ? dz * invDist : bike.vz;
            const push = falloff * falloff * wakeScale * (isLowSpeedBike ? 0.35 : 1.0);

            px[i] += (outX * 0.75 + bike.vx * 0.65) * push;
            py[i] += (isLowSpeedBike ? 0.08 : 0.28) * push;
            pz[i] += (outZ * 0.75 + bike.vz * 0.65) * push;
            grounded[i] = 0;
          }
        }
      }

      // 3. Inextensible distance constraints + terrain collision relaxation
      for (let iter = 0; iter < VERLET_CONSTRAINT_ITERS; iter++) {
        this._syncPinnedEndpoints(s, state);

        for (let k = 0; k < RIBBON_SEGMENTS; k++) {
          if (brokenSeg[k]) continue;
          const dx = px[k + 1] - px[k];
          const dy = py[k + 1] - py[k];
          const dz = pz[k + 1] - pz[k];
          const dist = Math.hypot(dx, dy, dz);
          if (dist < 1e-6) continue;

          const diff = (dist - restLen) / dist;
          const pinA = pinned[k];
          const pinB = pinned[k + 1];
          if (pinA && pinB) continue;

          if (pinA) {
            px[k + 1] -= dx * diff;
            py[k + 1] -= dy * diff;
            pz[k + 1] -= dz * diff;
          } else if (pinB) {
            px[k] += dx * diff;
            py[k] += dy * diff;
            pz[k] += dz * diff;
          } else {
            const half = diff * 0.5;
            px[k] += dx * half;
            py[k] += dy * half;
            pz[k] += dz * half;
            px[k + 1] -= dx * half;
            py[k + 1] -= dy * half;
            pz[k + 1] -= dz * half;
          }
        }

        // Ground collision clamping after each iteration so constraints never push nodes underground
        for (let i = 0; i < N; i++) {
          if (pinned[i]) continue;
          const minY = this._getGroundHeight(s, px[i], pz[i]) + VERLET_GROUND_CLEARANCE;
          if (py[i] <= minY) {
            py[i] = minY;
            if (oy[i] > minY) {
              oy[i] = minY;
            }
            grounded[i] = 1;
          } else {
            grounded[i] = 0;
          }
        }
      }

      // 3b. Hard per-link max stretch ratio clamp when bike is stalled/creeping (< 1.4 m/s)
      if (isLowSpeedBike && hasLowSpeedContact) {
        this._syncPinnedEndpoints(s, state);
        // Forward clamp pulling k+1 directly toward k when connected to a pinned start or free chain
        for (let k = 0; k < RIBBON_SEGMENTS; k++) {
          if (brokenSeg[k]) continue;
          const dx = px[k + 1] - px[k];
          const dy = py[k + 1] - py[k];
          const dz = pz[k + 1] - pz[k];
          const dist = Math.hypot(dx, dy, dz);
          if (dist <= maxLowSpeedLen || dist < 1e-6) continue;
          if (pinned[k] && pinned[k + 1]) continue;

          const excessRatio = (dist - maxLowSpeedLen) / dist;
          if (pinned[k + 1]) {
            px[k] += dx * excessRatio;
            py[k] += dy * excessRatio;
            pz[k] += dz * excessRatio;
            ox[k] = px[k] - (px[k] - ox[k]) * VERLET_LOW_SPEED_CONTACT_DAMP;
            oy[k] = py[k] - (py[k] - oy[k]) * VERLET_LOW_SPEED_CONTACT_DAMP;
            oz[k] = pz[k] - (pz[k] - oz[k]) * VERLET_LOW_SPEED_CONTACT_DAMP;
          } else {
            px[k + 1] -= dx * excessRatio;
            py[k + 1] -= dy * excessRatio;
            pz[k + 1] -= dz * excessRatio;
            ox[k + 1] = px[k + 1] - (px[k + 1] - ox[k + 1]) * VERLET_LOW_SPEED_CONTACT_DAMP;
            oy[k + 1] = py[k + 1] - (py[k + 1] - oy[k + 1]) * VERLET_LOW_SPEED_CONTACT_DAMP;
            oz[k + 1] = pz[k + 1] - (pz[k + 1] - oz[k + 1]) * VERLET_LOW_SPEED_CONTACT_DAMP;
          }
        }
        // Backward clamp ensuring right-anchored halves are equally tight
        for (let k = RIBBON_SEGMENTS - 1; k >= 0; k--) {
          if (brokenSeg[k]) continue;
          const dx = px[k + 1] - px[k];
          const dy = py[k + 1] - py[k];
          const dz = pz[k + 1] - pz[k];
          const dist = Math.hypot(dx, dy, dz);
          if (dist <= maxLowSpeedLen || dist < 1e-6) continue;
          if (pinned[k] && pinned[k + 1]) continue;

          const excessRatio = (dist - maxLowSpeedLen) / dist;
          if (pinned[k]) {
            px[k + 1] -= dx * excessRatio;
            py[k + 1] -= dy * excessRatio;
            pz[k + 1] -= dz * excessRatio;
            ox[k + 1] = px[k + 1] - (px[k + 1] - ox[k + 1]) * VERLET_LOW_SPEED_CONTACT_DAMP;
            oy[k + 1] = py[k + 1] - (py[k + 1] - oy[k + 1]) * VERLET_LOW_SPEED_CONTACT_DAMP;
            oz[k + 1] = pz[k + 1] - (pz[k + 1] - oz[k + 1]) * VERLET_LOW_SPEED_CONTACT_DAMP;
          } else {
            px[k] += dx * excessRatio;
            py[k] += dy * excessRatio;
            pz[k] += dz * excessRatio;
            ox[k] = px[k] - (px[k] - ox[k]) * VERLET_LOW_SPEED_CONTACT_DAMP;
            oy[k] = py[k] - (py[k] - oy[k]) * VERLET_LOW_SPEED_CONTACT_DAMP;
            oz[k] = pz[k] - (pz[k] - oz[k]) * VERLET_LOW_SPEED_CONTACT_DAMP;
          }
        }
      }

      // 4. NaN / Infinity safety guard, live Z bounds & motion tracking
      for (let i = 0; i < N; i++) {
        const posFinite =
          Number.isFinite(px[i]) && Number.isFinite(py[i]) && Number.isFinite(pz[i]);
        const prevFinite =
          Number.isFinite(ox[i]) && Number.isFinite(oy[i]) && Number.isFinite(oz[i]);
        if (!posFinite) {
          const t = i / RIBBON_SEGMENTS;
          px[i] = this._spanAX[s] + (this._spanBX[s] - this._spanAX[s]) * t;
          pz[i] = this._spanAZ[s] + (this._spanBZ[s] - this._spanAZ[s]) * t;
          const groundY = this._getGroundHeight(s, px[i], pz[i]);
          const fallbackGroundY =
            Number.isFinite(this._spanAY[s]) && Number.isFinite(this._spanBY[s])
              ? Math.min(this._spanAY[s], this._spanBY[s]) - 0.85
              : 0;
          py[i] = (Number.isFinite(groundY) ? groundY : fallbackGroundY) + VERLET_GROUND_CLEARANCE;
          ox[i] = px[i];
          oy[i] = py[i];
          oz[i] = pz[i];
          grounded[i] = 1;
          if (step === substeps - 1) {
            if (pz[i] < liveMinZ) liveMinZ = pz[i];
            if (pz[i] > liveMaxZ) liveMaxZ = pz[i];
          }
          continue;
        }
        if (!prevFinite) {
          ox[i] = px[i];
          oy[i] = py[i];
          oz[i] = pz[i];
        }
        if (step === substeps - 1) {
          if (pz[i] < liveMinZ) liveMinZ = pz[i];
          if (pz[i] > liveMaxZ) liveMaxZ = pz[i];
          if (!pinned[i]) {
            const moveSq =
              (px[i] - ox[i]) * (px[i] - ox[i]) +
              (py[i] - oy[i]) * (py[i] - oy[i]) +
              (pz[i] - oz[i]) * (pz[i] - oz[i]);
            if (moveSq > maxMoveSq) maxMoveSq = moveSq;
          }
        }
      }
    }

    if (liveMinZ <= liveMaxZ) {
      state.liveMinZ = liveMinZ;
      state.liveMaxZ = liveMaxZ;
    }

    const sleepThresholdSq = VERLET_SLEEP_SPEED * subDt * (VERLET_SLEEP_SPEED * subDt);
    if (!bikeNear && maxMoveSq < sleepThresholdSq) {
      state.sleepTimer += clampedDt;
    } else {
      state.sleepTimer = 0;
    }

    return state.sleepTimer < VERLET_SLEEP_DURATION;
  }

  _writeVerletRibbonGeometry(s, state) {
    const chunkIdx = this._spanChunkIdx[s];
    const posAttr = this._chunkPosAttrs[chunkIdx];
    if (!posAttr || !posAttr.array) return;
    const normAttr = this._chunkNormalAttrs ? this._chunkNormalAttrs[chunkIdx] : null;
    const normArr = normAttr && normAttr.array ? normAttr.array : null;

    const posArr = posAttr.array;
    const baseVertex = this._spanVertOffset[s];
    const vertCount = this._spanVertCount[s];

    // Mark aSpanMeta with torn sentinel (-1.0) once so the vertex shader bypasses
    // catenary wind/wake displacement, Rodrigues twist, and mid-distance widening.
    const metaAttr = this._chunkSpanMetaAttrs ? this._chunkSpanMetaAttrs[chunkIdx] : null;
    if (metaAttr && metaAttr.array) {
      const metaArr = metaAttr.array;
      const metaStart = baseVertex * 4;
      if (metaArr[metaStart] >= 0.0) {
        const metaCount = vertCount * 4;
        for (let m = 0; m < metaCount; m += 4) {
          metaArr[metaStart + m] = -1.0;
          metaArr[metaStart + m + 1] = 0.0;
          metaArr[metaStart + m + 2] = 0.0;
          metaArr[metaStart + m + 3] = 0.0;
        }
        markAttrDirtyRange(metaAttr, metaStart, metaCount);
      }
    }

    const px = state.px;
    const py = state.py;
    const pz = state.pz;
    const brokenSeg = state.brokenSeg;
    const halfWidth = state.halfWidth;
    const spanNX = this._spanNX[s];
    const spanNZ = this._spanNZ[s];
    const phase = this._spanPhase[s];

    let hasPrevFrame = false;
    let prevUx = 0;
    let prevUy = 1;
    let prevUz = 0;

    for (let k = 0; k <= RIBBON_SEGMENTS; k++) {
      const hasPrev = k > 0 && !brokenSeg[k - 1];
      const hasNext = k < RIBBON_SEGMENTS && !brokenSeg[k];

      let tx = 0;
      let ty = 0;
      let tz = 0;

      if (hasPrev && hasNext) {
        tx = px[k + 1] - px[k - 1];
        ty = py[k + 1] - py[k - 1];
        tz = pz[k + 1] - pz[k - 1];
      } else if (hasNext) {
        tx = px[k + 1] - px[k];
        ty = py[k + 1] - py[k];
        tz = pz[k + 1] - pz[k];
      } else if (hasPrev) {
        tx = px[k] - px[k - 1];
        ty = py[k] - py[k - 1];
        tz = pz[k] - pz[k - 1];
      } else {
        tx = this._spanBX[s] - this._spanAX[s];
        ty = this._spanBY[s] - this._spanAY[s];
        tz = this._spanBZ[s] - this._spanAZ[s];
      }

      const tLen = Math.hypot(tx, ty, tz);
      if (tLen > 1e-6) {
        tx /= tLen;
        ty /= tLen;
        tz /= tLen;
      } else {
        tx = 0;
        ty = -1;
        tz = 0;
      }

      // Continuous parallel-transport frame propagation along each connected scrap
      // prevents abrupt 90-degree flips and inverted/mirrored text quads.
      let ux = 0;
      let uy = 0;
      let uz = 0;

      if (!hasPrev || !hasPrevFrame) {
        // Seed the start of each scrap from world up, smoothly falling back to span
        // normal only if the starting tangent is nearly vertical.
        const seedVert = clamp((Math.abs(ty) - 0.85) / 0.14, 0.0, 1.0);
        const refX = spanNX * seedVert;
        const refY = 1.0 - seedVert;
        const refZ = spanNZ * seedVert;
        const dotRT = refX * tx + refY * ty + refZ * tz;
        ux = refX - tx * dotRT;
        uy = refY - ty * dotRT;
        uz = refZ - tz * dotRT;
      } else {
        // Parallel-transport previous un-fluttered up vector perpendicular to current T
        const dotPT = prevUx * tx + prevUy * ty + prevUz * tz;
        ux = prevUx - tx * dotPT;
        uy = prevUy - ty * dotPT;
        uz = prevUz - tz * dotPT;
      }

      let uLen = Math.hypot(ux, uy, uz);
      if (uLen < 1e-5) {
        // Fallback horizontal normal if tangent aligns with reference
        const dotNT = spanNX * tx + spanNZ * tz;
        ux = spanNX - tx * dotNT;
        uy = -ty * dotNT;
        uz = spanNZ - tz * dotNT;
        uLen = Math.hypot(ux, uy, uz);
        if (uLen < 1e-5) {
          ux = 0;
          uy = 1;
          uz = 0;
          uLen = 1.0;
        }
      }
      ux /= uLen;
      uy /= uLen;
      uz /= uLen;

      // Smoothly stabilize non-vertical nodes toward world up with a single continuous weight
      // (no abrupt grounded vs airborne jump) and sign consistency to avoid flipping.
      const horizFactor = clamp(1.0 - Math.abs(ty), 0.0, 1.0);
      const upWeight = 0.08 * horizFactor;
      if (upWeight > 1e-4) {
        let wux = -tx * ty;
        let wuy = 1.0 - ty * ty;
        let wuz = -tz * ty;
        const wuLen = Math.hypot(wux, wuy, wuz);
        if (wuLen > 1e-5) {
          wux /= wuLen;
          wuy /= wuLen;
          wuz /= wuLen;
          if (wux * ux + wuy * uy + wuz * uz < 0) {
            wux = -wux;
            wuy = -wuy;
            wuz = -wuz;
          }
          ux = ux * (1.0 - upWeight) + wux * upWeight;
          uy = uy * (1.0 - upWeight) + wuy * upWeight;
          uz = uz * (1.0 - upWeight) + wuz * upWeight;
          const nULen = Math.hypot(ux, uy, uz);
          if (nULen > 1e-5) {
            ux /= nULen;
            uy /= nULen;
            uz /= nULen;
          }
        }
      }

      // Clamp consecutive width-vector rotation so dot(u_i, u_{i-1}) >= 0.75, preventing
      // razor-thin 90°/180° ribbon pinching when tangents drop sharply at tear breaks.
      if (hasPrev && hasPrevFrame) {
        let dotPrev = ux * prevUx + uy * prevUy + uz * prevUz;
        if (dotPrev < 0) {
          ux = -ux;
          uy = -uy;
          uz = -uz;
          dotPrev = -dotPrev;
        }
        if (dotPrev < 0.75) {
          const blend = clamp((0.75 - dotPrev) / (1.0 - dotPrev + 1e-5), 0.0, 0.85);
          ux = ux * (1.0 - blend) + prevUx * blend;
          uy = uy * (1.0 - blend) + prevUy * blend;
          uz = uz * (1.0 - blend) + prevUz * blend;
          const clampedLen = Math.hypot(ux, uy, uz);
          if (clampedLen > 1e-5) {
            ux /= clampedLen;
            uy /= clampedLen;
            uz /= clampedLen;
          }
        }
      }

      // Persist clean un-fluttered frame for the next connected node
      prevUx = ux;
      prevUy = uy;
      prevUz = uz;
      hasPrevFrame = true;

      // Apply gentle flutter roll locally without feeding it back into parallel transport
      let rux = ux;
      let ruy = uy;
      let ruz = uz;
      if (!state.pinned[k] && !state.grounded[k]) {
        const twist = Math.sin(this._time * 5.2 + k * 0.9 + phase) * 0.12;
        const c = Math.cos(twist);
        const sn = Math.sin(twist);
        // Binormal B = T x U
        const bx = ty * uz - tz * uy;
        const by = tz * ux - tx * uz;
        const bz = tx * uy - ty * ux;
        rux = ux * c + bx * sn;
        ruy = uy * c + by * sn;
        ruz = uz * c + bz * sn;
      }

      // Gently taper ribbon half-width on torn scraps (0.88x) and at free cut tips (0.72x)
      // so torn strips never balloon overly wide right next to the FPV handlebar.
      const isFreeTip = !state.pinned[k] && (!hasPrev || !hasNext);
      const nodeHalfWidth = halfWidth * (isFreeTip ? 0.72 : 0.88);
      const oxW = rux * nodeHalfWidth;
      const oyW = ruy * nodeHalfWidth;
      const ozW = ruz * nodeHalfWidth;

      const v0 = (baseVertex + k * 2) * 3;
      posArr[v0] = px[k] - oxW;
      posArr[v0 + 1] = py[k] - oyW;
      posArr[v0 + 2] = pz[k] - ozW;

      const v1 = v0 + 3;
      posArr[v1] = px[k] + oxW;
      posArr[v1 + 1] = py[k] + oyW;
      posArr[v1 + 2] = pz[k] + ozW;

      if (normArr) {
        // Outward surface normal N = normalize(T x rU) matching live draped/twisted scrap orientation
        let nx = ty * ruz - tz * ruy;
        let ny = tz * rux - tx * ruz;
        let nz = tx * ruy - ty * rux;
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen > 1e-6) {
          nx /= nLen;
          ny /= nLen;
          nz /= nLen;
        } else {
          nx = 0;
          ny = 1;
          nz = 0;
        }
        normArr[v0] = nx;
        normArr[v0 + 1] = ny;
        normArr[v0 + 2] = nz;
        normArr[v1] = nx;
        normArr[v1 + 1] = ny;
        normArr[v1 + 2] = nz;
      }
    }

    markAttrDirtyRange(posAttr, baseVertex * 3, vertCount * 3);
    if (normAttr) {
      markAttrDirtyRange(normAttr, baseVertex * 3, vertCount * 3);
    }
  }

  _updateTapeTearing(safeDt, bike, tearCallback) {
    if (!this.spanCount || !this._spanTorn) return;

    const usePrev =
      bike.valid &&
      this._prevBikeValid &&
      Math.hypot(bike.x - this._prevBikeX, bike.z - this._prevBikeZ) < 8.0;
    const prevX = this._prevBikeX;
    const prevZ = this._prevBikeZ;
    const distOut = this._distScratch;

    // 1. Check intact spans inside active swept Z window against bike position / swept segment
    if (bike.valid && bike.speedKmh > TEAR_MIN_SPEED_KMH) {
      const minSweepZ = usePrev ? Math.min(prevZ, bike.z) : bike.z;
      const maxSweepZ = usePrev ? Math.max(prevZ, bike.z) : bike.z;

      const startZ = minSweepZ - this._maxSpanZLen - 1.5;
      const endZ = maxSweepZ + 1.5;
      const startIdx = lowerBoundByZ(this._sortedSpanIndices, this._spanMinZ, startZ);

      for (let idx = startIdx; idx < this.spanCount; idx++) {
        const s = this._sortedSpanIndices[idx];
        if (this._spanMinZ[s] > endZ) break;
        if (this._spanTorn[s]) continue;
        if (this._spanMaxZ[s] < minSweepZ - 1.5) continue;

        // Vertical overlap check: bike height within [yMin - padBelow, yMax + padAbove]
        if (bike.y < this._spanMinY[s] - TEAR_HEIGHT_PAD_BELOW || bike.y > this._spanMaxY[s] + TEAR_HEIGHT_PAD_ABOVE) {
          continue;
        }

        const ax = this._spanAX[s];
        const az = this._spanAZ[s];
        const bx = this._spanBX[s];
        const bz = this._spanBZ[s];

        let hit = false;
        let hitT = 0.5;

        // Exact swept 2D segment-segment crossing test prevents high-speed tunneling
        if (usePrev && segmentIntersect2D(prevX, prevZ, bike.x, bike.z, ax, az, bx, bz, distOut)) {
          hit = true;
          hitT = distOut.t;
        } else {
          let distSq = pointToSegmentDist2D(bike.x, bike.z, ax, az, bx, bz, distOut);
          if (distSq < TEAR_HIT_RADIUS_SQ) {
            hit = true;
            hitT = distOut.t;
          } else if (usePrev) {
            const midX = (prevX + bike.x) * 0.5;
            const midZ = (prevZ + bike.z) * 0.5;
            distSq = pointToSegmentDist2D(midX, midZ, ax, az, bx, bz, distOut);
            if (distSq < TEAR_HIT_RADIUS_SQ) {
              hit = true;
              hitT = distOut.t;
            } else {
              distSq = pointToSegmentDist2D(prevX, prevZ, ax, az, bx, bz, distOut);
              if (distSq < TEAR_HIT_RADIUS_SQ) {
                hit = true;
                hitT = distOut.t;
              }
            }
          }
        }

        if (hit) {
          this._tearSpan(s, hitT, bike.vx, bike.vz, bike.speedKmh, tearCallback);
        }
      }
    }

    // 2. Check already-torn spans for multi-tears on live intact Verlet segments (or wake if bike nearby)
    if (bike.valid && this._tornSpansList.length > 0) {
      const canTear = bike.speedKmh > TEAR_MIN_SPEED_KMH;
      const minSweepZ = usePrev ? Math.min(prevZ, bike.z) : bike.z;
      const maxSweepZ = usePrev ? Math.max(prevZ, bike.z) : bike.z;
      for (let tIdx = 0; tIdx < this._tornSpansList.length; tIdx++) {
        const s = this._tornSpansList[tIdx];
        const state = this._spanVerlet[s];
        if (!state) continue;

        // Broadphase Z check using swept bike Z interval vs live torn Verlet bounds + original span bounds + wake pad
        const liveMinZ = Number.isFinite(state.liveMinZ) ? state.liveMinZ : this._spanMinZ[s];
        const liveMaxZ = Number.isFinite(state.liveMaxZ) ? state.liveMaxZ : this._spanMaxZ[s];
        const spanMinZ = Math.min(this._spanMinZ[s], liveMinZ) - 4.0;
        const spanMaxZ = Math.max(this._spanMaxZ[s], liveMaxZ) + 4.0;
        if (maxSweepZ < spanMinZ || minSweepZ > spanMaxZ) continue;

        const px = state.px;
        const py = state.py;
        const pz = state.pz;
        const brokenSeg = state.brokenSeg;

        let cutSeg = -1;
        let nearWake = false;

        for (let k = 0; k < RIBBON_SEGMENTS; k++) {
          if (brokenSeg[k]) continue;
          const ay = py[k];
          const by = py[k + 1];
          const minY = (ay < by ? ay : by) - TEAR_HEIGHT_PAD_BELOW;
          const maxY = (ay > by ? ay : by) + TEAR_HEIGHT_PAD_ABOVE;
          if (bike.y < minY || bike.y > maxY) continue;

          const ax = px[k];
          const az = pz[k];
          const bx = px[k + 1];
          const bz = pz[k + 1];

          if (canTear) {
            if (usePrev && segmentIntersect2D(prevX, prevZ, bike.x, bike.z, ax, az, bx, bz, distOut)) {
              cutSeg = k;
              break;
            }
            const distSq = pointToSegmentDist2D(bike.x, bike.z, ax, az, bx, bz, distOut);
            if (distSq < TEAR_HIT_RADIUS_SQ) {
              cutSeg = k;
              break;
            }
            if (distSq < VERLET_WAKE_RADIUS_SQ) {
              nearWake = true;
            }
          } else {
            const distSq = pointToSegmentDist2D(bike.x, bike.z, ax, az, bx, bz, distOut);
            if (distSq < VERLET_WAKE_RADIUS_SQ) {
              nearWake = true;
            }
          }
        }

        if (cutSeg >= 0) {
          this._applyMultiTear(s, cutSeg, bike.vx, bike.vz, bike.speedKmh, tearCallback);
        } else if (nearWake) {
          state.sleepTimer = 0;
          this._activateTornSpan(s);
        }
      }
    }

    if (bike.valid) {
      this._prevBikeValid = true;
      this._prevBikeX = bike.x;
      this._prevBikeZ = bike.z;
    }

    // 3. Step Verlet physics for active torn spans; settled spans sleep to save CPU
    if (this._activeTornList.length > 0) {
      let writeIdx = 0;
      for (let i = 0; i < this._activeTornList.length; i++) {
        const s = this._activeTornList[i];
        this._spanTearAge[s] += safeDt;
        const state = this._spanVerlet[s];
        if (!state) {
          this._spanActiveFlag[s] = 0;
          continue;
        }
        const stayActive = this._stepVerletSpan(s, safeDt, bike);
        this._writeVerletRibbonGeometry(s, state);
        if (stayActive) {
          this._activeTornList[writeIdx++] = s;
        } else {
          this._spanActiveFlag[s] = 0;
        }
      }
      this._activeTornList.length = writeIdx;
    }
  }

  /**
   * Updates ribbon wind/bike-wake shader uniforms, per-span tearing physics,
   * and damped-spring pole flex physics.
   * @param {number} dt Delta time in seconds.
   * @param {object} bikeState `{ x, y, z, speedKmh }` (or `{ position, speedKmh/speed }`).
   * @param {function} [onTapeTearOverride] Optional callback `(x, y, z, speedKmh)` on tear.
   */
  update(dt, bikeState, onTapeTearOverride) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, MAX_DT) : 0;
    this._time += safeDt;

    const bike = extractBikeState(bikeState, this._bikeStateScratch);

    // O(1) GPU uniform update for catenary ribbon wind wave & bike wake
    this._uniforms.uTime.value = this._time;
    if (bike.valid) {
      this._uniforms.uBikePos.value.set(bike.x, bike.y, bike.z);
      this._uniforms.uBikeSpeed.value = bike.speedKmh;
    } else {
      this._uniforms.uBikeSpeed.value = 0;
    }
    this._uniforms.uWindStrength.value = this.windStrength;

    // Distance-gate castShadow on tape & pole chunks around the active bike
    this._updateShadowCulling(bike);

    if (safeDt === 0) return;

    // Per-span physical tape tearing detection & dirty-range animation
    const tearCb = typeof onTapeTearOverride === 'function' ? onTapeTearOverride : this.onTapeTear;
    this._updateTapeTearing(safeDt, bike, tearCb);

    if (this.postCount === 0 || !this.poleMesh) return;

    const k = this.stiffness;
    const c = this.damping;
    const maxBend = this.maxBend;
    const wakeR = this.wakeRadius;
    const wakeRSq = wakeR * wakeR;
    const impactR = this.impactRadius;
    const impactRSq = impactR * impactR;
    let matrixDirty = false;

    // 1. Fast spatial Z-window pass around bikeState.z for aerodynamic wake & direct impact
    if (bike.valid) {
      const startIdx = lowerBoundByZ(
        this._sortedPoleIndices,
        this._postZ,
        bike.z - this.spatialWindowZ
      );
      const maxZ = bike.z + this.spatialWindowZ;
      const speedNorm = bike.speedKmh / 65.0;
      const wakePower = bike.speedKmh > this.wakeMinSpeedKmh ? speedNorm * speedNorm : 0;

      for (let s = startIdx; s < this.postCount; s++) {
        const i = this._sortedPoleIndices[s];
        const pz = this._postZ[i];
        if (pz > maxZ) break;

        const py = this._postY[i];
        if (Math.abs(py - bike.y) >= 2.2) continue;

        const dx = this._postX[i] - bike.x;
        const dz = pz - bike.z;
        const distSq = dx * dx + dz * dz;
        if (distSq > wakeRSq) continue;

        const dist = Math.sqrt(distSq);
        const invDist = dist > 1e-4 ? 1.0 / dist : 0;
        const dirX = dist > 1e-4 ? dx * invDist : 1.0;
        const dirZ = dist > 1e-4 ? dz * invDist : 0.0;

        let changed = false;

        // Direct brush / impact: snappy elastic deflection away from bike
        if (distSq <= impactRSq) {
          const pen = 1.0 - dist / impactR;
          const impactImpulse = (8.5 + speedNorm * 6.5) * (0.45 + pen * 0.55);
          this._velX[i] += dirX * impactImpulse * safeDt * 18.0;
          this._velZ[i] += dirZ * impactImpulse * safeDt * 18.0;
          changed = true;
        }

        // Slipstream wind wake: smooth lateral/forward aerodynamic impulse
        if (wakePower > 0) {
          const falloff = 1.0 - dist / wakeR;
          const wakeFactor = wakePower * falloff * falloff * safeDt * 14.0;
          // Outward lateral push + subtle forward slipstream drag
          this._velX[i] += (dirX * 0.8 + bike.vx * 0.45) * wakeFactor;
          this._velZ[i] += (dirZ * 0.8 + bike.vz * 0.45) * wakeFactor;
          changed = true;
        }

        if (changed && this._poleActive[i] === 0) {
          this._poleActive[i] = 1;
          this._activePoleList.push(i);
        }
      }
    }

    // 2. Integrate only actively flexing poles (zero work for stationary poles!)
    let writeIdx = 0;
    for (let a = 0; a < this._activePoleList.length; a++) {
      const i = this._activePoleList[a];
      let bx = this._bendX[i];
      let bz = this._bendZ[i];
      let vx = this._velX[i];
      let vz = this._velZ[i];

      // Damped harmonic oscillator: a = -k * x - c * v
      vx += (-k * bx - c * vx) * safeDt;
      vz += (-k * bz - c * vz) * safeDt;

      bx += vx * safeDt;
      bz += vz * safeDt;

      // Clamp total bend magnitude to maxBend (0.52 rad)
      const bendMag = Math.hypot(bx, bz);
      if (bendMag > maxBend) {
        const scale = maxBend / bendMag;
        bx *= scale;
        bz *= scale;
        vx *= 0.5;
        vz *= 0.5;
      }

      // Guard against NaN/Infinity
      if (!Number.isFinite(bx) || !Number.isFinite(bz) || !Number.isFinite(vx) || !Number.isFinite(vz)) {
        bx = 0;
        bz = 0;
        vx = 0;
        vz = 0;
      }

      if (
        Math.abs(bx) < ACTIVE_EPSILON_ANGLE &&
        Math.abs(bz) < ACTIVE_EPSILON_ANGLE &&
        Math.abs(vx) < ACTIVE_EPSILON_VEL &&
        Math.abs(vz) < ACTIVE_EPSILON_VEL
      ) {
        // Pole settled back to rest
        this._bendX[i] = 0;
        this._bendZ[i] = 0;
        this._velX[i] = 0;
        this._velZ[i] = 0;
        this._poleActive[i] = 0;
        this._writePoleMatrix(i);
        this._poleChunkDirty[this._poleChunkIdx[i]] = 1;
        matrixDirty = true;
      } else {
        this._bendX[i] = bx;
        this._bendZ[i] = bz;
        this._velX[i] = vx;
        this._velZ[i] = vz;
        this._writePoleMatrix(i);
        this._poleChunkDirty[this._poleChunkIdx[i]] = 1;
        matrixDirty = true;
        this._activePoleList[writeIdx++] = i;
      }
    }
    this._activePoleList.length = writeIdx;

    if (matrixDirty) {
      for (let c = 0; c < this.poleMeshes.length; c++) {
        if (this._poleChunkDirty[c]) {
          this.poleMeshes[c].instanceMatrix.needsUpdate = true;
          this._poleChunkDirty[c] = 0;
        }
      }
    }
  }

  /**
   * Zeros all pole bend angles and velocities and restores all torn tape spans on run restart.
   */
  reset() {
    this._time = 0;
    this._uniforms.uTime.value = 0;
    this._uniforms.uBikePos.value.set(0, -9999, 0);
    this._uniforms.uBikeSpeed.value = 0;
    this._prevBikeValid = false;
    this._lastShadowGateZ = NaN;

    if (this.postCount > 0) {
      this._bendX.fill(0);
      this._bendZ.fill(0);
      this._velX.fill(0);
      this._velZ.fill(0);
      this._poleActive.fill(0);
      this._activePoleList.length = 0;

      if (this.poleMeshes && this.poleMeshes.length > 0) {
        for (let i = 0; i < this.postCount; i++) {
          this._writePoleMatrix(i);
        }
        for (let c = 0; c < this.poleMeshes.length; c++) {
          this.poleMeshes[c].instanceMatrix.needsUpdate = true;
          this._poleChunkDirty[c] = 0;
        }
      }
    }

    if (this.spanCount > 0 && this._spanTorn) {
      let anyTorn = false;
      for (let s = 0; s < this.spanCount; s++) {
        if (!this._spanTorn[s]) continue;
        anyTorn = true;
        const chunkIdx = this._spanChunkIdx[s];
        const baseVertex = this._spanVertOffset[s];
        const vertCount = this._spanVertCount[s];

        // Restore all zeroed quad indices for every cut made on this span
        const state = this._spanVerlet ? this._spanVerlet[s] : null;
        if (state && state.cuts && state.cuts.length > 0) {
          for (let c = 0; c < state.cuts.length; c++) {
            this._restoreSpanQuad(s, state.cuts[c]);
          }
        } else {
          this._restoreSpanQuad(s, this._spanTearK[s]);
        }

        // Restore pristine catenary vertex positions and normals
        const posAttr = this._chunkPosAttrs[chunkIdx];
        const basePos = this._chunkBasePositions[chunkIdx];
        if (posAttr && basePos) {
          const start = baseVertex * 3;
          const end = start + vertCount * 3;
          posAttr.array.set(basePos.subarray(start, end), start);
          markAttrDirtyRange(posAttr, start, vertCount * 3);
        }
        const normAttr = this._chunkNormalAttrs ? this._chunkNormalAttrs[chunkIdx] : null;
        const baseNorm = this._chunkBaseNormals ? this._chunkBaseNormals[chunkIdx] : null;
        if (normAttr && baseNorm) {
          const start = baseVertex * 3;
          const end = start + vertCount * 3;
          normAttr.array.set(baseNorm.subarray(start, end), start);
          markAttrDirtyRange(normAttr, start, vertCount * 3);
        }
        const metaAttr = this._chunkSpanMetaAttrs ? this._chunkSpanMetaAttrs[chunkIdx] : null;
        const baseMeta = this._chunkBaseSpanMeta ? this._chunkBaseSpanMeta[chunkIdx] : null;
        if (metaAttr && baseMeta) {
          const start = baseVertex * 4;
          const end = start + vertCount * 4;
          metaAttr.array.set(baseMeta.subarray(start, end), start);
          markAttrDirtyRange(metaAttr, start, vertCount * 4);
        }
      }

      if (anyTorn) {
        this._spanTorn.fill(0);
        this._spanActiveFlag.fill(0);
        this._spanTearT.fill(0);
        this._spanTearAge.fill(0);
        this._spanTearDirX.fill(0);
        this._spanTearDirZ.fill(0);
        this._spanTearK.fill(0);
        if (this._spanVerlet) this._spanVerlet.fill(null);
      }
      this._activeTornList.length = 0;
      this._tornSpansList.length = 0;
      this._tearCount = 0;
      this._detachedScrapCount = 0;
    }
  }

  /**
   * Returns the total number of tears recorded (including multi-tears on already-torn spans).
   */
  getTearCount() {
    return this._tearCount || 0;
  }

  /**
   * Returns the count of detached middle ribbon scraps not connected to either pole.
   */
  getActiveDetachedScrapCount() {
    return this._detachedScrapCount || 0;
  }

  /**
   * Returns read-only diagnostics about currently torn tape spans (count + up to 20 samples).
   */
  getTornSpans(maxSamples = 20) {
    const spans = [];
    if (this.spanCount > 0 && this._spanTorn) {
      const limit = Number.isFinite(maxSamples) && maxSamples > 0 ? Math.floor(maxSamples) : 20;
      for (let s = 0; s < this.spanCount && spans.length < limit; s++) {
        if (!this._spanTorn[s]) continue;
        const state = this._spanVerlet ? this._spanVerlet[s] : null;
        spans.push({
          index: s,
          tearT: this._spanTearT[s],
          tearK: this._spanTearK[s],
          cuts: state ? state.cuts.slice() : [this._spanTearK[s]],
          detachedCount: state ? state.detachedCount : 0,
          age: this._spanTearAge[s],
          dirX: this._spanTearDirX[s],
          dirZ: this._spanTearDirZ[s],
        });
      }
    }
    return {
      count: this.getTearCount(),
      detachedScraps: this.getActiveDetachedScrapCount(),
      spans,
    };
  }

  /**
   * Distance-gates `castShadow` on Z-chunked tape ribbon and flex-pole meshes so
   * only the nearest 1–2 chunks around the bike/camera cast shadows.
   * Preserves `receiveShadow = true` on all chunks and disables all on `'low'`.
   * @param {{ x: number, y: number, z: number, valid: boolean }} bike
   * @param {boolean} [force=false]
   */
  _updateShadowCulling(bike, force = false) {
    const isLow = this._shadowQuality === 'low';
    const hasBike = Boolean(bike && bike.valid);
    if (!force && !isLow && hasBike && Number.isFinite(this._lastShadowGateZ) && Math.abs(bike.z - this._lastShadowGateZ) < 6.0) {
      return;
    }
    this._lastShadowGateZ = hasBike ? bike.z : NaN;

    const maxActive = isLow ? 0 : (this._shadowMaxChunks || 2);
    const gateList = (meshes) => {
      if (!meshes || meshes.length === 0) return;
      if (maxActive <= 0) {
        for (let i = 0; i < meshes.length; i++) {
          const m = meshes[i];
          if (m) m.castShadow = false;
        }
        return;
      }
      if (!hasBike) {
        for (let i = 0; i < meshes.length; i++) {
          const m = meshes[i];
          if (m) m.castShadow = i < maxActive;
        }
        return;
      }

      // Find indices of the nearest `maxActive` chunks using boundingSphere distance
      const k = Math.min(maxActive, meshes.length);
      const bestIdx = new Array(k);
      const bestDist = new Array(k);
      for (let j = 0; j < k; j++) {
        bestIdx[j] = -1;
        bestDist[j] = Infinity;
      }
      const bx = bike.x;
      const by = bike.y;
      const bz = bike.z;

      for (let i = 0; i < meshes.length; i++) {
        const m = meshes[i];
        if (!m) continue;
        const sphere = m.boundingSphere || (m.geometry && m.geometry.boundingSphere);
        let dist = Infinity;
        if (sphere && sphere.center) {
          const dx = sphere.center.x - bx;
          const dy = sphere.center.y - by;
          const dz = sphere.center.z - bz;
          dist = Math.hypot(dx, dy, dz) - (sphere.radius || 0);
        }
        if (dist < bestDist[k - 1]) {
          let pos = k - 1;
          while (pos > 0 && dist < bestDist[pos - 1]) {
            bestDist[pos] = bestDist[pos - 1];
            bestIdx[pos] = bestIdx[pos - 1];
            pos--;
          }
          bestDist[pos] = dist;
          bestIdx[pos] = i;
        }
      }

      for (let i = 0; i < meshes.length; i++) {
        const m = meshes[i];
        if (!m) continue;
        let active = false;
        for (let j = 0; j < k; j++) {
          if (i === bestIdx[j]) {
            active = true;
            break;
          }
        }
        m.castShadow = active;
      }
    };

    gateList(this.tapeMeshes);
    gateList(this.poleMeshes);
  }

  /**
   * Adjusts shadow casting on tape ribbon and pole meshes based on quality tier.
   * Keeps `receiveShadow = true` always while disabling `castShadow` on `'low'`
   * to save shadow draw calls on low-end mobile GPUs.
   * @param {'low' | 'medium' | 'high' | 'ultra'} quality
   */
  setShadowQuality(quality) {
    const q =
      quality === 'low' || quality === 'medium' || quality === 'high' || quality === 'ultra'
        ? quality
        : 'high';
    this._shadowQuality = q;
    this._shadowMaxChunks = q === 'ultra' ? 4 : (q === 'low' ? 0 : 2);
    this._updateShadowCulling(this._bikeStateScratch, true);
    if (this.tapeMeshes) {
      for (let i = 0; i < this.tapeMeshes.length; i++) {
        const mesh = this.tapeMeshes[i];
        if (mesh) mesh.receiveShadow = true;
      }
    }
    if (this.poleMeshes) {
      for (let i = 0; i < this.poleMeshes.length; i++) {
        const mesh = this.poleMeshes[i];
        if (mesh) mesh.receiveShadow = true;
      }
    }
  }

  /**
   * Releases GPU resources created by this system.
   * Shared asset geometry/material (`assets.poleGeometry`, `assets.poleMaterial`, `assets.tapeTextures`)
   * are left untouched so callers can reuse them safely.
   */
  dispose() {
    let mainGeomDisposed = false;
    if (this.tapeGeometries) {
      for (let i = 0; i < this.tapeGeometries.length; i++) {
        const g = this.tapeGeometries[i];
        if (g === this.tapeGeometry) mainGeomDisposed = true;
        if (g && typeof g.dispose === 'function') g.dispose();
      }
    }
    if (!mainGeomDisposed && this.tapeGeometry && typeof this.tapeGeometry.dispose === 'function') {
      this.tapeGeometry.dispose();
    }
    if (this.tapeMaterial && typeof this.tapeMaterial.dispose === 'function') {
      this.tapeMaterial.dispose();
    }
    if (this.tapeMeshes && this.group && typeof this.group.remove === 'function') {
      for (let i = 0; i < this.tapeMeshes.length; i++) {
        const m = this.tapeMeshes[i];
        if (m) this.group.remove(m);
      }
    }
    const disposedInstanced = new Set();
    if (this.poleMeshes) {
      for (let i = 0; i < this.poleMeshes.length; i++) {
        const m = this.poleMeshes[i];
        if (!m) continue;
        if (this.group && typeof this.group.remove === 'function') {
          this.group.remove(m);
        }
        if (typeof m.dispose === 'function' && !disposedInstanced.has(m)) {
          disposedInstanced.add(m);
          m.dispose();
        }
      }
    }
    if (this.group && typeof this.group.traverse === 'function') {
      this.group.traverse((obj) => {
        if (obj && obj.isInstancedMesh && typeof obj.dispose === 'function' && !disposedInstanced.has(obj)) {
          disposedInstanced.add(obj);
          obj.dispose();
        }
      });
    }
    if (this.group && typeof this.group.clear === 'function') {
      this.group.clear();
    }
    this.tapeGeometries = [];
    this.tapeMeshes = [];
    this.poleMeshes = [];
    this._chunkBasePositions = [];
    this._chunkBaseNormals = [];
    this._chunkBaseSpanMeta = [];
    this._chunkPosAttrs = [];
    this._chunkNormalAttrs = [];
    this._chunkSpanMetaAttrs = [];
    this._chunkIdxAttrs = [];
    this._activeTornList.length = 0;
    this._tornSpansList.length = 0;
    if (this._spanVerlet) this._spanVerlet.fill(null);
    this._detachedScrapCount = 0;
    this.tapeGeometry = null;
    this.tapeMaterial = null;
    this.tapeMesh = null;
    this.poleMesh = null;
    this._tapeShader = null;
  }
}
