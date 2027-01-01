/**
 * RiderRagdollSystem.js
 * Pure ES module, zero bare 'three' imports, zero per-frame GC allocations.
 *
 * APEX DH-29 // ROSELINE STAGE
 * Real 3D Position-Verlet Humanoid Ragdoll + Detached 3-Node Bike Tumble System.
 *
 * Inspired by Thomas Jakobsen's "Advanced Character Physics" (Verlet integration,
 * distance stick relaxation, anti-fold minimum-distance constraints, and
 * terrain/obstacle projection with tangential friction + restitution).
 *
 * Exports:
 *   export class RiderRagdollSystem
 */

const FIXED_DT = 1 / 60;
const MAX_FRAME_DT = 0.05;
const SOLVER_ITERATIONS = 10;
const GRAVITY_Y = -9.81 * 1.18; // Slightly punchy gravity for crisp DH crash arcs
const AIR_DAMPING = 0.992;
const GROUND_FRICTION = 0.76; // Tangential velocity retained per impact step
const GROUND_RESTITUTION = 0.24;
const BIKE_RESTITUTION = 0.30;
const BIKE_FRICTION = 0.80;
const IMPACT_SPEED_THRESHOLD = 2.2; // m/s normal speed to emit impactEvent
const IMPACT_COOLDOWN_SEC = 0.14;   // Per-node throttle
const SLEEP_SPEED_THRESHOLD = 0.18; // m/s below which grounded nodes bleed residual jitter
const WHEEL_RADIUS = 0.365;
const BIKE_HALF_WHEELBASE = 0.64;   // 1.28m total wheelbase
const BIKE_FRAME_HEIGHT = 0.82;     // topTube node height above axle line
const OBSTACLE_SEARCH_RADIUS = 2.5;
const MAX_IMPACT_EVENTS_PER_STEP = 12;

// Palette matching Rider V3 (RiderHelmetModule, RiderTorsoModule, RiderArmsModule, RiderLegsModule)
const PALETTE = {
  helmet: 0x161920,       // Carbon-look obsidian shell
  visor: 0x12141a,        // Matte obsidian charcoal visor / frame
  jersey: 0x12141a,       // Matte obsidian charcoal jersey
  shorts: 0x181b22,       // Cordura ripstop charcoal shorts
  sock: 0x242832,         // Ribbed dark MTB crew socks
  titanium: 0xe4e8f0,     // Brushed titanium upper chest yoke & shoulder caps
  armorCarbon: 0x1c202a,  // Carbon-look elbow / knee / shin armor caps
  armorSlate: 0x2a2f39,   // Anodized slate / buckle / hardware
  armorLight: 0x8d97a8,   // Brushed silver / titanium trim accents
  rose: 0xff4d8d,         // Electric rose speed slashes, visor edge, outriggers, #29 accents
  gloveShoe: 0x1d2028,    // Dark MTB gloves & Five Ten suede upper
  midsole: 0x4a5362,      // Contrast dark-titanium shoe midsole
  outsole: 0x0d0f13,      // Stealth rubber outsole
  lensBase: 0x3b1526,     // Iridium rose-magenta base
  lensEmissive: 0xc43b85, // Iridium magenta-rose glow
  grille: 0x07080a,       // Recessed chinbar vent grille
};

/**
 * Injects the same tuned warm-cool Fresnel rim-light as StylizedDHRider (DownhillBikeAssembly.js)
 * into MeshStandardMaterial via onBeforeCompile so crashing has zero color/shading pop.
 */
function applyRiderRimLight(mat, strength = 0.20) {
  mat.onBeforeCompile = (shader) => {
    const rimBlock = `
      vec3 apexN = normalize(normal);
      float apexRim = pow(1.0 - max(dot(apexN, normalize(vViewPosition)), 0.0), 2.35);
      float apexWarmMix = smoothstep(-0.35, 0.65, apexN.y * 0.58 + apexN.x * 0.42);
      vec3 apexRimCol = mix(vec3(0.45, 0.58, 0.96), vec3(1.00, 0.76, 0.46), apexWarmMix);
      totalEmissiveRadiance += apexRim * apexRimCol * ${strength.toFixed(3)};
    `;
    if (shader.fragmentShader.includes('#include <emissivemap_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\n${rimBlock}`
      );
    } else if (shader.fragmentShader.includes('#include <opaque_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `vec3 apexN = normalize(normal);\nfloat apexRim = pow(1.0 - max(dot(apexN, normalize(vViewPosition)), 0.0), 2.35);\nfloat apexWarmMix = smoothstep(-0.35, 0.65, apexN.y * 0.58 + apexN.x * 0.42);\nvec3 apexRimCol = mix(vec3(0.45, 0.58, 0.96), vec3(1.00, 0.76, 0.46), apexWarmMix);\noutgoingLight += apexRim * apexRimCol * ${strength.toFixed(3)};\n#include <opaque_fragment>`
      );
    }
  };
  mat.customProgramCacheKey = () => `apex-dh-rider-wc-rim-${strength.toFixed(3)}`;
  return mat;
}

// Local rider stance coordinates in bike space (Y-up, +Z forward, +X rider left, -X rider right)
const RIDER_NODE_DEFS = [
  { name: 'pelvis',    x:  0.000, y: 0.985, z: -0.335, radius: 0.13, invMass: 0.48 },
  { name: 'chest',     x:  0.000, y: 1.275, z: -0.095, radius: 0.15, invMass: 0.45 },
  { name: 'head',      x:  0.000, y: 1.500, z:  0.068, radius: 0.135, invMass: 0.82 },
  { name: 'shoulderL', x:  0.198, y: 1.308, z: -0.042, radius: 0.085, invMass: 0.90 },
  { name: 'shoulderR', x: -0.198, y: 1.308, z: -0.042, radius: 0.085, invMass: 0.90 },
  { name: 'elbowL',    x:  0.362, y: 1.178, z:  0.092, radius: 0.065, invMass: 1.15 },
  { name: 'elbowR',    x: -0.362, y: 1.178, z:  0.092, radius: 0.065, invMass: 1.15 },
  { name: 'handL',     x:  0.335, y: 1.045, z:  0.268, radius: 0.055, invMass: 1.45 },
  { name: 'handR',     x: -0.335, y: 1.045, z:  0.268, radius: 0.055, invMass: 1.45 },
  { name: 'kneeL',     x:  0.156, y: 0.692, z: -0.145, radius: 0.080, invMass: 0.85 },
  { name: 'kneeR',     x: -0.156, y: 0.708, z:  0.038, radius: 0.080, invMass: 0.85 },
  { name: 'footL',     x:  0.140, y: 0.376, z: -0.371, radius: 0.075, invMass: 1.10 },
  { name: 'footR',     x: -0.140, y: 0.376, z: -0.041, radius: 0.075, invMass: 1.10 },
];

const NODE_INDEX = Object.create(null);
for (let i = 0; i < RIDER_NODE_DEFS.length; i++) {
  NODE_INDEX[RIDER_NODE_DEFS[i].name] = i;
}

// Compute exact rest distance between two local stance points
function stanceDist(aName, bName) {
  const a = RIDER_NODE_DEFS[NODE_INDEX[aName]];
  const b = RIDER_NODE_DEFS[NODE_INDEX[bName]];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// Constraint pairs: structural bones, rigid torso truss braces, and anti-fold min-distance constraints
const RIDER_CONSTRAINTS = [
  // 12 Structural bone sticks (exact rest length from stance)
  { a: 'pelvis',    b: 'chest',     rest: stanceDist('pelvis', 'chest'),       kind: 'exact', stiffness: 1.0 },
  { a: 'chest',     b: 'head',      rest: stanceDist('chest', 'head'),         kind: 'exact', stiffness: 0.96 },
  { a: 'chest',     b: 'shoulderL', rest: stanceDist('chest', 'shoulderL'),    kind: 'exact', stiffness: 1.0 },
  { a: 'chest',     b: 'shoulderR', rest: stanceDist('chest', 'shoulderR'),    kind: 'exact', stiffness: 1.0 },
  { a: 'shoulderL', b: 'elbowL',    rest: stanceDist('shoulderL', 'elbowL'),   kind: 'exact', stiffness: 0.96 },
  { a: 'shoulderR', b: 'elbowR',    rest: stanceDist('shoulderR', 'elbowR'),   kind: 'exact', stiffness: 0.96 },
  { a: 'elbowL',    b: 'handL',     rest: stanceDist('elbowL', 'handL'),       kind: 'exact', stiffness: 0.95 },
  { a: 'elbowR',    b: 'handR',     rest: stanceDist('elbowR', 'handR'),       kind: 'exact', stiffness: 0.95 },
  { a: 'pelvis',    b: 'kneeL',     rest: stanceDist('pelvis', 'kneeL'),       kind: 'exact', stiffness: 0.98 },
  { a: 'pelvis',    b: 'kneeR',     rest: stanceDist('pelvis', 'kneeR'),       kind: 'exact', stiffness: 0.98 },
  { a: 'kneeL',     b: 'footL',     rest: stanceDist('kneeL', 'footL'),        kind: 'exact', stiffness: 0.96 },
  { a: 'kneeR',     b: 'footR',     rest: stanceDist('kneeR', 'footR'),        kind: 'exact', stiffness: 0.96 },

  // Rigid torso truss / brace sticks (keeps torso solid and prevents pancake collapse)
  { a: 'pelvis',    b: 'shoulderL', rest: stanceDist('pelvis', 'shoulderL'),   kind: 'exact', stiffness: 0.94 },
  { a: 'pelvis',    b: 'shoulderR', rest: stanceDist('pelvis', 'shoulderR'),   kind: 'exact', stiffness: 0.94 },
  { a: 'shoulderL', b: 'shoulderR', rest: stanceDist('shoulderL', 'shoulderR'), kind: 'exact', stiffness: 0.98 },

  // Minimum-distance anti-fold constraints (prevent limbs/head turning inside-out)
  { a: 'head',      b: 'pelvis',    rest: 0.56, kind: 'min', stiffness: 0.85 },
  { a: 'handL',     b: 'handR',     rest: 0.14, kind: 'min', stiffness: 0.70 },
  { a: 'kneeL',     b: 'kneeR',     rest: 0.16, kind: 'min', stiffness: 0.78 },
  { a: 'elbowL',    b: 'pelvis',    rest: 0.25, kind: 'min', stiffness: 0.75 },
  { a: 'elbowR',    b: 'pelvis',    rest: 0.25, kind: 'min', stiffness: 0.75 },
  // Mild extra head-shoulder braces so the neck doesn't fold backwards inside the backplate
  { a: 'head',      b: 'shoulderL', rest: 0.22, kind: 'min', stiffness: 0.72 },
  { a: 'head',      b: 'shoulderR', rest: 0.22, kind: 'min', stiffness: 0.72 },
].map((c) => ({
  i: NODE_INDEX[c.a],
  j: NODE_INDEX[c.b],
  rest: c.rest,
  isMin: c.kind === 'min',
  stiffness: c.stiffness,
}));

// Detached 3-node rigid Verlet bike frame local positions (bike origin = ground contact under axle mid)
const BIKE_NODE_DEFS = [
  { name: 'frontAxle', x: 0, y: WHEEL_RADIUS,                     z:  BIKE_HALF_WHEELBASE, radius: WHEEL_RADIUS, invMass: 0.35 },
  { name: 'rearAxle',  x: 0, y: WHEEL_RADIUS,                     z: -BIKE_HALF_WHEELBASE, radius: WHEEL_RADIUS, invMass: 0.35 },
  { name: 'topTube',   x: 0, y: WHEEL_RADIUS + BIKE_FRAME_HEIGHT, z:  0,                   radius: 0.28,         invMass: 0.55 },
];

const BIKE_SIDE_LEN = Math.sqrt(BIKE_HALF_WHEELBASE * BIKE_HALF_WHEELBASE + BIKE_FRAME_HEIGHT * BIKE_FRAME_HEIGHT);
const BIKE_CONSTRAINTS = [
  { i: 0, j: 1, rest: BIKE_HALF_WHEELBASE * 2 }, // wheelbase ~1.28m
  { i: 0, j: 2, rest: BIKE_SIDE_LEN },           // frontAxle <-> topTube
  { i: 1, j: 2, rest: BIKE_SIDE_LEN },           // rearAxle  <-> topTube
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function finiteOr(v, fallback = 0) {
  return Number.isFinite(v) ? v : fallback;
}

/**
 * Queries nearby cylindrical colliders from the track using either:
 *   1. track.getCollidersNear(x, z, radius) if provided
 *   2. Fast binary Z-window search over track.getColliders() (sorted ascending by z)
 */
function gatherCollidersNear(track, x, z, radius, outList) {
  outList.length = 0;
  if (!track) return outList;

  if (typeof track.getCollidersNear === 'function') {
    const found = track.getCollidersNear(x, z, radius);
    if (Array.isArray(found)) {
      for (let i = 0; i < found.length; i++) outList.push(found[i]);
    }
    return outList;
  }

  if (typeof track.getColliders !== 'function') return outList;
  const all = track.getColliders();
  if (!Array.isArray(all) || all.length === 0) return outList;

  const zMin = z - radius - 1.5;
  const zMax = z + radius + 1.5;

  // Binary search for first collider with c.z >= zMin
  let lo = 0;
  let hi = all.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (all[mid].z < zMin) lo = mid + 1;
    else hi = mid;
  }

  for (let i = lo; i < all.length; i++) {
    const c = all[i];
    if (c.z > zMax) break;
    const dx = x - c.x;
    const dz = z - c.z;
    const maxR = radius + (c.radius || 0.35);
    if (dx * dx + dz * dz <= maxR * maxR) {
      outList.push(c);
    }
  }
  return outList;
}

export class RiderRagdollSystem {
  /**
   * @param {object} THREE - Three.js module reference
   * @param {THREE.Scene} scene - Target scene where RagdollRiderRoot is mounted
   * @param {object} track - DownhillTerrainTrack instance
   */
  constructor(THREE, scene, track) {
    this.THREE = THREE;
    this.scene = scene || null;
    this.track = track || null;
    this._track = this.track;

    this.active = false;
    this.elapsed = 0;
    this.accumulator = 0;
    this.flightDistanceM = 0;
    this.reason = '';
    this.cameraMode = 'chase';
    this.headVisible = true;
    this._simTime = 0;

    // Origin of ejection for horizontal flightDistanceM
    this._ejectOriginX = 0;
    this._ejectOriginZ = 0;

    // Pre-allocated Verlet nodes (13 humanoid)
    this.nodes = RIDER_NODE_DEFS.map((def) => ({
      name: def.name,
      localX: def.x,
      localY: def.y,
      localZ: def.z,
      pos: new THREE.Vector3(def.x, def.y, def.z),
      prevPos: new THREE.Vector3(def.x, def.y, def.z),
      radius: def.radius,
      invMass: def.invMass,
      lastImpactTime: -10,
      grounded: false,
    }));

    // Pre-allocated Bike 3-node rigid Verlet frame
    this.bikeNodes = BIKE_NODE_DEFS.map((def) => ({
      name: def.name,
      localX: def.x,
      localY: def.y,
      localZ: def.z,
      pos: new THREE.Vector3(def.x, def.y, def.z),
      prevPos: new THREE.Vector3(def.x, def.y, def.z),
      radius: def.radius,
      invMass: def.invMass,
      lastImpactTime: -10,
      grounded: false,
    }));

    // Reusable scratch buffers (zero per-frame allocations)
    this._tmpV0 = new THREE.Vector3();
    this._tmpV1 = new THREE.Vector3();
    this._tmpV2 = new THREE.Vector3();
    this._tmpRight = new THREE.Vector3();
    this._tmpTorsoRight = new THREE.Vector3();
    this._tmpHipOffset = new THREE.Vector3();
    this._tmpUp = new THREE.Vector3();
    this._tmpForward = new THREE.Vector3();
    this._tmpMatrix = new THREE.Matrix4();
    this._tmpQuat = new THREE.Quaternion();
    this._upAxis = new THREE.Vector3(0, 1, 0);
    this._nearbyColliders = [];

    // Pre-allocated impact event pool for zero-GC returns
    this._impactPool = [];
    for (let i = 0; i < MAX_IMPACT_EVENTS_PER_STEP; i++) {
      this._impactPool.push({
        type: 'body',
        pos: new THREE.Vector3(),
        intensity: 0,
      });
    }
    this._impactEvents = [];
    this._impactCount = 0;

    // Pre-allocated public state & camera pose objects
    this._state = {
      active: false,
      elapsed: 0,
      flightDistanceM: 0,
      reason: '',
      speedMs: 0,
      pelvisPos: new THREE.Vector3(),
      chestPos: new THREE.Vector3(),
      headPos: new THREE.Vector3(),
      headQuat: new THREE.Quaternion(),
      headForward: new THREE.Vector3(0, 0, 1),
      headUp: new THREE.Vector3(0, 1, 0),
      bikePos: new THREE.Vector3(),
      impactEvents: this._impactEvents,
    };

    this._cameraPose = {
      active: false,
      pelvisPos: new THREE.Vector3(),
      chestPos: new THREE.Vector3(),
      headPos: new THREE.Vector3(),
      headQuat: new THREE.Quaternion(),
      headForward: new THREE.Vector3(0, 0, 1),
      headUp: new THREE.Vector3(0, 1, 0),
      bikePos: new THREE.Vector3(),
      elapsed: 0,
      flightDistanceM: 0,
    };

    // Build lightweight stylized 3D ragdoll rider meshes matching Rider V3
    this._disposables = { geometries: [], materials: [], textures: [] };
    this.root = this._buildRiderMeshes();
    this.root.visible = false;
    if (this.scene && typeof this.scene.add === 'function') {
      this.scene.add(this.root);
    }

    // Track constraint/node counts for diagnostics
    this.nodeCount = this.nodes.length;
    this.constraintCount = RIDER_CONSTRAINTS.length;
    this.bikeNodeCount = this.bikeNodes.length;
    this.bikeConstraintCount = BIKE_CONSTRAINTS.length;
  }

  _trackGeo(geo) {
    this._disposables.geometries.push(geo);
    return geo;
  }

  _trackMat(mat) {
    this._disposables.materials.push(mat);
    return mat;
  }

  _trackTex(tex) {
    if (tex) this._disposables.textures.push(tex);
    return tex;
  }

  _makeCanvas(w, h) {
    if (typeof document === 'undefined' || !document.createElement) return null;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  _finalizeCanvasTex(canvas, { repeatX = 1, repeatY = 1, srgb = true, clampEdge = false } = {}) {
    if (!canvas) return null;
    const THREE = this.THREE;
    const tex = new THREE.CanvasTexture(canvas);
    const wrap = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.wrapS = wrap;
    tex.wrapT = wrap;
    tex.repeat.set(repeatX, repeatY);
    if (srgb && 'SRGBColorSpace' in THREE) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.needsUpdate = true;
    return this._trackTex(tex);
  }

  _createCarbonTex() {
    const size = 128;
    const c = this._makeCanvas(size, size);
    if (!c) return null;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0e1014';
    ctx.fillRect(0, 0, size, size);
    const cell = 16;
    for (let row = 0; row < size / cell; row++) {
      for (let col = 0; col < size / cell; col++) {
        const horiz = ((col + row) & 3) < 2;
        const x = col * cell;
        const y = row * cell;
        const grad = horiz
          ? ctx.createLinearGradient(x, y, x, y + cell)
          : ctx.createLinearGradient(x, y, x + cell, y);
        grad.addColorStop(0.0, '#101218');
        grad.addColorStop(0.5, horiz ? '#2e3442' : '#232834');
        grad.addColorStop(1.0, '#101218');
        ctx.fillStyle = grad;
        ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
      }
    }
    return this._finalizeCanvasTex(c, { repeatX: 3, repeatY: 3, srgb: true });
  }

  _createIridiumLensTex() {
    const w = 256;
    const h = 128;
    const c = this._makeCanvas(w, h);
    if (!c) return null;
    const ctx = c.getContext('2d');
    const vGrad = ctx.createLinearGradient(0, 0, 0, h);
    vGrad.addColorStop(0.0, '#1e0b38');
    vGrad.addColorStop(0.20, '#5a1e72');
    vGrad.addColorStop(0.38, '#d93878');
    vGrad.addColorStop(0.52, '#ff866b');
    vGrad.addColorStop(0.64, '#ffd09c');
    vGrad.addColorStop(0.78, '#c43b85');
    vGrad.addColorStop(1.0, '#1e0b38');
    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle horizon sky reflection streak
    ctx.beginPath();
    ctx.moveTo(w * 0.08, h * 0.24);
    ctx.quadraticCurveTo(w * 0.5, h * 0.14, w * 0.92, h * 0.26);
    ctx.lineTo(w * 0.90, h * 0.36);
    ctx.quadraticCurveTo(w * 0.5, h * 0.25, w * 0.10, h * 0.34);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.34)';
    ctx.fill();

    return this._finalizeCanvasTex(c, { repeatX: 1, repeatY: 1, srgb: true, clampEdge: true });
  }

  _createGoggleStrapTex() {
    const w = 512;
    const h = 128;
    const c = this._makeCanvas(w, h);
    if (!c) return null;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#15171d';
    ctx.fillRect(0, 0, w, h);

    // Electric rose top/bottom pinstripes + brushed titanium hairlines
    ctx.fillStyle = '#ff4d8d';
    ctx.fillRect(0, 10, w, 7);
    ctx.fillRect(0, h - 17, w, 7);
    ctx.fillStyle = '#cfd6e3';
    ctx.fillRect(0, 21, w, 2);
    ctx.fillRect(0, h - 23, w, 2);

    // Crisp APEX // 29 branding repeated around left/rear/right
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 900 32px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    for (const item of [
      { x: 96, text: 'APEX' },
      { x: 256, text: 'APEX // 29' },
      { x: 416, text: 'APEX' },
    ]) {
      if (item.text.includes('//')) {
        const p1 = 'APEX ';
        const p2 = '//';
        const p3 = ' 29';
        const w1 = ctx.measureText(p1).width;
        const w2 = ctx.measureText(p2).width;
        const w3 = ctx.measureText(p3).width;
        const startX = item.x - (w1 + w2 + w3) * 0.5;
        ctx.textAlign = 'left';
        ctx.fillStyle = '#f2f5fa';
        ctx.fillText(p1, startX, h * 0.5 + 1);
        ctx.fillStyle = '#ff4d8d';
        ctx.fillText(p2, startX + w1, h * 0.5 + 1);
        ctx.fillStyle = '#f2f5fa';
        ctx.fillText(p3, startX + w1 + w2, h * 0.5 + 1);
        ctx.textAlign = 'center';
      } else {
        ctx.fillStyle = '#f2f5fa';
        ctx.fillText(item.text, item.x, h * 0.5 + 1);
      }
    }
    return this._finalizeCanvasTex(c, { repeatX: 1, repeatY: 1, srgb: true, clampEdge: true });
  }

  _createBackJerseyTex() {
    const w = 512;
    const h = 512;
    const c = this._makeCanvas(w, h);
    if (!c) return null;
    const ctx = c.getContext('2d');

    // Matte obsidian charcoal base
    ctx.fillStyle = '#12141a';
    ctx.fillRect(0, 0, w, h);

    // Brushed titanium upper back yoke (#e4e8f0)
    const yGrad = ctx.createLinearGradient(0, 0, 0, 155);
    yGrad.addColorStop(0.0, '#eff2f7');
    yGrad.addColorStop(0.6, '#e4e8f0');
    yGrad.addColorStop(1.0, '#c8cfdb');
    ctx.fillStyle = yGrad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(w, 0);
    ctx.lineTo(w, 128);
    ctx.lineTo(w * 0.80, 162);
    ctx.lineTo(w * 0.50, 134);
    ctx.lineTo(w * 0.20, 162);
    ctx.lineTo(0, 128);
    ctx.closePath();
    ctx.fill();

    // Electric rose hairline flanking yoke bottom edge
    ctx.strokeStyle = '#ff4d8d';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(0, 134);
    ctx.lineTo(w * 0.20, 168);
    ctx.lineTo(w * 0.50, 140);
    ctx.lineTo(w * 0.80, 168);
    ctx.lineTo(w, 134);
    ctx.stroke();

    // APEX FACTORY header on upper yoke
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#11141b';
    ctx.font = '900 34px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('APEX FACTORY', w * 0.5, 78);

    // Bold World-Cup Race Number: 29
    ctx.font = '900 220px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
    ctx.strokeStyle = '#090b10';
    ctx.lineWidth = 14;
    ctx.strokeText('29', w * 0.5, 290);
    ctx.strokeStyle = '#ff4d8d';
    ctx.lineWidth = 5;
    ctx.strokeText('29', w * 0.5, 290);
    ctx.fillStyle = '#eef2f9';
    ctx.fillText('29', w * 0.5, 290);

    // Dynamic electric-rose speed chevrons beneath 29
    ctx.fillStyle = '#ff4d8d';
    ctx.beginPath();
    ctx.moveTo(96, 420);
    ctx.lineTo(256, 382);
    ctx.lineTo(416, 420);
    ctx.lineTo(416, 438);
    ctx.lineTo(256, 400);
    ctx.lineTo(96, 438);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#c8d0df';
    ctx.font = '800 20px "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('DH-29  •  CARBON PRO', w * 0.5, 470);

    return this._finalizeCanvasTex(c, { repeatX: 1, repeatY: 1, srgb: true, clampEdge: true });
  }

  _createSegmentMesh(radiusTop, radiusBottom, mat, radialSegs = 6, scaleX = 1.0, scaleZ = 1.0) {
    const THREE = this.THREE;
    const geo = this._trackGeo(new THREE.CylinderGeometry(radiusTop, radiusBottom, 1.0, radialSegs, 1));
    if (scaleX !== 1.0 || scaleZ !== 1.0) {
      geo.scale(scaleX, 1.0, scaleZ);
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  _buildRiderMeshes() {
    const THREE = this.THREE;
    const root = new THREE.Group();
    root.name = 'RagdollRiderRoot';

    // Lightweight Rider V3 procedural canvas PBR textures
    const carbonTex = this._createCarbonTex();
    const iridiumLensTex = this._createIridiumLensTex();
    const goggleStrapTex = this._createGoggleStrapTex();
    const backJerseyTex = this._createBackJerseyTex();

    // Materials matching Rider V3 (smooth shading + warm-cool Fresnel rim-light hook)
    const matHelmet = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: carbonTex ? 0xffffff : PALETTE.helmet,
      map: carbonTex,
      roughness: 0.30,
      metalness: 0.28,
    }), 0.22));
    const matArmorCarbon = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: carbonTex ? 0xd8dde8 : PALETTE.armorCarbon,
      map: carbonTex,
      roughness: 0.34,
      metalness: 0.24,
    }), 0.22));
    const matVisor = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: PALETTE.visor, roughness: 0.56, metalness: 0.14,
    }), 0.16));
    const matJersey = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: PALETTE.jersey, roughness: 0.86, metalness: 0.04,
    }), 0.20));
    const matBackJersey = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: backJerseyTex ? 0xffffff : PALETTE.jersey,
      map: backJerseyTex,
      roughness: 0.82,
      metalness: 0.05,
    }), 0.18));
    const matShorts = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: PALETTE.shorts, roughness: 0.90, metalness: 0.03,
    }), 0.18));
    const matSock = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: PALETTE.sock, roughness: 0.92, metalness: 0.02,
    }), 0.16));
    const matTitanium = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: PALETTE.titanium, roughness: 0.42, metalness: 0.42,
    }), 0.22));
    const matArmorSlate = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: PALETTE.armorSlate, roughness: 0.46, metalness: 0.48,
    }), 0.22));
    const matArmorLight = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: PALETTE.armorLight, roughness: 0.38, metalness: 0.58,
    }), 0.22));
    const matRose = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: PALETTE.rose, emissive: PALETTE.rose, emissiveIntensity: 0.32, roughness: 0.38, metalness: 0.22,
    }), 0.24));
    const matGloveShoe = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: PALETTE.gloveShoe, roughness: 0.84, metalness: 0.06,
    }), 0.18));
    const matMidsole = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: PALETTE.midsole, roughness: 0.68, metalness: 0.18,
    }), 0.16));
    const matOutsole = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: PALETTE.outsole, roughness: 0.94, metalness: 0.02,
    }), 0.12));
    const matGrille = this._trackMat(new THREE.MeshStandardMaterial({
      color: PALETTE.grille, roughness: 0.92, metalness: 0.10,
    }));
    const matLens = this._trackMat(new THREE.MeshStandardMaterial({
      color: iridiumLensTex ? 0xffffff : PALETTE.lensBase,
      map: iridiumLensTex,
      emissive: PALETTE.lensEmissive,
      emissiveIntensity: iridiumLensTex ? 0.22 : 0.45,
      roughness: 0.08,
      metalness: 0.92,
    }));
    const matStrap = this._trackMat(applyRiderRimLight(new THREE.MeshStandardMaterial({
      color: goggleStrapTex ? 0xffffff : PALETTE.rose,
      map: goggleStrapTex,
      roughness: 0.78,
      metalness: 0.08,
    }), 0.16));

    const roundedPanelGeo = (width, height, depth, cornerRadius, bevelSize, bevelThickness) => {
      const w = Math.max(0.008, width - bevelSize * 2);
      const h = Math.max(0.008, height - bevelSize * 2);
      const d = Math.max(0.004, depth - bevelThickness * 2);
      const hw = w * 0.5;
      const hh = h * 0.5;
      const r = Math.min(cornerRadius, hw * 0.85, hh * 0.85);
      const shape = new THREE.Shape();
      shape.moveTo(-hw + r, -hh);
      shape.lineTo(hw - r, -hh);
      shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
      shape.lineTo(hw, hh - r);
      shape.quadraticCurveTo(hw, hh, hw - r, hh);
      shape.lineTo(-hw + r, hh);
      shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
      shape.lineTo(-hw, -hh + r);
      shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: d,
        bevelEnabled: true,
        bevelSegments: 2,
        steps: 1,
        bevelSize,
        bevelThickness,
        curveSegments: 6,
      });
      geo.center();
      return this._trackGeo(geo);
    };

    // -------------------------------------------------------------------------
    // Torso group: #29 APEX Jersey + Titanium Yoke + Flat Carbon Leatt Neck Brace
    // -------------------------------------------------------------------------
    const torsoGroup = new THREE.Group();
    torsoGroup.name = 'RagdollTorso';
    root.add(torsoGroup);

    // Ripstop charcoal shorts pelvis seat + CNC ratchet belt buckle
    const pelvisBlock = new THREE.Mesh(roundedPanelGeo(0.28, 0.135, 0.185, 0.045, 0.020, 0.026), matShorts);
    pelvisBlock.position.set(0, -0.17, 0);
    pelvisBlock.castShadow = true;
    torsoGroup.add(pelvisBlock);

    const belt = new THREE.Mesh(roundedPanelGeo(0.292, 0.032, 0.194, 0.014, 0.005, 0.009), matArmorSlate);
    belt.position.set(0, -0.10, 0);
    torsoGroup.add(belt);

    const beltBuckle = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(0.048, 0.026, 0.016)), matRose);
    beltBuckle.position.set(0, -0.10, 0.098);
    torsoGroup.add(beltBuckle);

    // Tapered athletic chest/back jersey (#12141a)
    const chestBlock = new THREE.Mesh(roundedPanelGeo(0.325, 0.305, 0.180, 0.052, 0.024, 0.030), matJersey);
    chestBlock.position.set(0, 0.072, 0);
    chestBlock.castShadow = true;
    torsoGroup.add(chestBlock);

    // Brushed titanium upper chest & shoulder yoke (#e4e8f0)
    const upperYoke = new THREE.Mesh(roundedPanelGeo(0.335, 0.108, 0.186, 0.038, 0.014, 0.016), matTitanium);
    upperYoke.position.set(0, 0.165, 0.002);
    torsoGroup.add(upperYoke);

    // Front chest electric-rose (#ff4d8d) speed chevrons
    const slashGeo = this._trackGeo(new THREE.BoxGeometry(0.115, 0.018, 0.016));
    const frontSlashL = new THREE.Mesh(slashGeo, matRose);
    frontSlashL.position.set(0.056, 0.078, 0.090);
    frontSlashL.rotation.z = 0.56;
    torsoGroup.add(frontSlashL);

    const frontSlashR = new THREE.Mesh(slashGeo, matRose);
    frontSlashR.position.set(-0.056, 0.078, 0.090);
    frontSlashR.rotation.z = -0.56;
    torsoGroup.add(frontSlashR);

    // Crisp #29 APEX back jersey panel (faces -Z so it reads unmistakably in chase crashes)
    const backJerseyPlate = new THREE.Mesh(
      this._trackGeo(new THREE.PlaneGeometry(0.275, 0.285)),
      matBackJersey
    );
    backJerseyPlate.position.set(0, 0.072, -0.094);
    backJerseyPlate.rotation.y = Math.PI;
    torsoGroup.add(backJerseyPlate);

    // Subtle low-profile rose hairline border at lower back hem
    const backHemTrim = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(0.25, 0.010, 0.014)), matRose);
    backHemTrim.position.set(0, -0.072, -0.088);
    torsoGroup.add(backHemTrim);

    // Sleek low-profile flat carbon Leatt neck brace collar (no bulky torus!)
    const neckBraceGroup = new THREE.Group();
    neckBraceGroup.position.set(0, 0.222, 0.008);
    torsoGroup.add(neckBraceGroup);

    const braceDeck = new THREE.Mesh(roundedPanelGeo(0.215, 0.018, 0.215, 0.068, 0.005, 0.005), matArmorCarbon);
    braceDeck.rotation.x = 0.14;
    neckBraceGroup.add(braceDeck);

    const braceTail = new THREE.Mesh(roundedPanelGeo(0.075, 0.014, 0.115, 0.022, 0.004, 0.004), matArmorCarbon);
    braceTail.position.set(0, -0.026, -0.105);
    braceTail.rotation.x = -0.52;
    neckBraceGroup.add(braceTail);

    const braceRoseTrim = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(0.044, 0.008, 0.022)), matRose);
    braceRoseTrim.position.set(0, 0.004, 0.104);
    neckBraceGroup.add(braceRoseTrim);

    this.torsoGroup = torsoGroup;

    // -------------------------------------------------------------------------
    // Full-face Carbon DH Helmet + Iridium Goggles (toggled for FPV crash cam)
    // -------------------------------------------------------------------------
    const headGroup = new THREE.Group();
    headGroup.name = 'RagdollHelmet';
    root.add(headGroup);

    // Carbon-look sculpted dark shell
    const helmetShellGeo = this._trackGeo(new THREE.SphereGeometry(0.118, 20, 14));
    helmetShellGeo.scale(0.90, 0.94, 1.13);
    const helmetShell = new THREE.Mesh(helmetShellGeo, matHelmet);
    helmetShell.castShadow = true;
    headGroup.add(helmetShell);

    // Brushed titanium aero crown ridge + electric rose center slash
    const crownGeo = this._trackGeo(new THREE.CapsuleGeometry(0.035, 0.155, 4, 10));
    crownGeo.rotateX(Math.PI * 0.5);
    crownGeo.scale(1.62, 0.52, 1.0);
    const crown = new THREE.Mesh(crownGeo, matTitanium);
    crown.position.set(0, 0.098, -0.012);
    headGroup.add(crown);

    const crownStripeGeo = this._trackGeo(new THREE.CapsuleGeometry(0.012, 0.175, 4, 8));
    crownStripeGeo.rotateX(Math.PI * 0.5);
    crownStripeGeo.scale(1.12, 0.44, 1.0);
    const crownStripe = new THREE.Mesh(crownStripeGeo, matRose);
    crownStripe.position.set(0, 0.110, -0.010);
    headGroup.add(crownStripe);

    // Sculpted rear ducktail spoiler fin (carbon deck + electric rose trailing lip)
    const ducktailDeck = new THREE.Mesh(roundedPanelGeo(0.112, 0.018, 0.072, 0.018, 0.004, 0.004), matArmorCarbon);
    ducktailDeck.position.set(0, 0.056, -0.140);
    ducktailDeck.rotation.x = 0.44;
    headGroup.add(ducktailDeck);

    const ducktailLip = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(0.106, 0.008, 0.014)), matRose);
    ducktailLip.position.set(0, 0.070, -0.170);
    ducktailLip.rotation.x = 0.44;
    headGroup.add(ducktailLip);

    // Protruding chinbar with recessed dark grille & horizontal titanium/rose vent bars
    const chinBarGeo = this._trackGeo(new THREE.CapsuleGeometry(0.035, 0.092, 4, 10));
    chinBarGeo.rotateZ(Math.PI * 0.5);
    chinBarGeo.scale(1.0, 0.94, 1.46);
    const chinBar = new THREE.Mesh(chinBarGeo, matHelmet);
    chinBar.position.set(0, -0.066, 0.116);
    headGroup.add(chinBar);

    const chinGrille = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(0.088, 0.036, 0.016)), matGrille);
    chinGrille.position.set(0, -0.068, 0.164);
    headGroup.add(chinGrille);

    const chinRoseBar = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(0.076, 0.007, 0.012)), matRose);
    chinRoseBar.position.set(0, -0.058, 0.172);
    headGroup.add(chinRoseBar);

    const chinTiBar = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(0.064, 0.006, 0.012)), matArmorLight);
    chinTiBar.position.set(0, -0.074, 0.171);
    headGroup.add(chinTiBar);

    // Angled moto visor with #ff4d8d leading edge & anodized side bolts
    const visorGeo = this._trackGeo(new THREE.CylinderGeometry(0.092, 0.106, 0.136, 12));
    visorGeo.rotateX(Math.PI * 0.5);
    visorGeo.scale(1.04, 0.14, 1.0);
    const visor = new THREE.Mesh(visorGeo, matArmorCarbon);
    visor.position.set(0, 0.094, 0.134);
    visor.rotation.x = 0.22;
    headGroup.add(visor);

    const visorRoseEdge = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(0.006, 0.006, 0.156, 10)), matRose);
    visorRoseEdge.rotation.z = Math.PI * 0.5;
    visorRoseEdge.position.set(0, 0.080, 0.198);
    visorRoseEdge.rotation.x = 0.22;
    headGroup.add(visorRoseEdge);

    const boltGeo = this._trackGeo(new THREE.CylinderGeometry(0.010, 0.010, 0.010, 8));
    boltGeo.rotateZ(Math.PI * 0.5);
    const visorBoltL = new THREE.Mesh(boltGeo, matRose);
    visorBoltL.position.set(0.098, 0.078, 0.048);
    headGroup.add(visorBoltL);
    const visorBoltR = new THREE.Mesh(boltGeo, matRose);
    visorBoltR.position.set(-0.098, 0.078, 0.048);
    headGroup.add(visorBoltR);

    // Wrap-around iridium rose-magenta mirror goggles + electric rose outriggers
    const goggleFrameGeo = this._trackGeo(new THREE.CapsuleGeometry(0.034, 0.118, 4, 10));
    goggleFrameGeo.rotateZ(Math.PI * 0.5);
    goggleFrameGeo.scale(1.0, 1.04, 0.45);
    const goggleFrame = new THREE.Mesh(goggleFrameGeo, matVisor);
    goggleFrame.position.set(0, 0.015, 0.124);
    headGroup.add(goggleFrame);

    const goggleLensGeo = this._trackGeo(new THREE.CapsuleGeometry(0.026, 0.108, 4, 10));
    goggleLensGeo.rotateZ(Math.PI * 0.5);
    goggleLensGeo.scale(1.0, 1.02, 0.34);
    const goggleLens = new THREE.Mesh(goggleLensGeo, matLens);
    goggleLens.position.set(0, 0.015, 0.137);
    headGroup.add(goggleLens);

    const outriggerGeo = this._trackGeo(new THREE.BoxGeometry(0.016, 0.034, 0.036));
    const outriggerL = new THREE.Mesh(outriggerGeo, matRose);
    outriggerL.position.set(0.096, 0.015, 0.108);
    outriggerL.rotation.y = 0.32;
    headGroup.add(outriggerL);
    const outriggerR = new THREE.Mesh(outriggerGeo, matRose);
    outriggerR.position.set(-0.096, 0.015, 0.108);
    outriggerR.rotation.y = -0.32;
    headGroup.add(outriggerR);

    // APEX // 29 elastic goggle strap wrapping around helmet shell
    const goggleStrapGeo = this._trackGeo(new THREE.CylinderGeometry(0.118, 0.118, 0.032, 20, 1, true));
    goggleStrapGeo.scale(0.955, 1.0, 1.13);
    const goggleStrap = new THREE.Mesh(goggleStrapGeo, matStrap);
    goggleStrap.position.set(0, 0.012, -0.006);
    goggleStrap.rotation.y = Math.PI * 0.5;
    headGroup.add(goggleStrap);

    this.headGroup = headGroup;

    // -------------------------------------------------------------------------
    // Limb segment meshes stretched between pairs of Verlet nodes
    // (Accent bands are parented to segments => zero extra per-frame math)
    // -------------------------------------------------------------------------
    const mkUpperSleeve = (mat) => {
      const m = this._createSegmentMesh(0.043, 0.055, mat, 10);
      const tiBand = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(0.050, 0.052, 0.10, 10)), matTitanium);
      tiBand.position.set(0, 0.20, 0);
      m.add(tiBand);
      const roseBand = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(0.049, 0.050, 0.045, 10)), matRose);
      roseBand.position.set(0, 0.08, 0);
      m.add(roseBand);
      return m;
    };

    const mkLowerSleeve = (mat) => {
      const m = this._createSegmentMesh(0.031, 0.041, mat, 10);
      const tiBand = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(0.035, 0.036, 0.06, 10)), matArmorLight);
      tiBand.position.set(0, 0.18, 0);
      m.add(tiBand);
      const roseBand = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(0.034, 0.035, 0.032, 10)), matRose);
      roseBand.position.set(0, 0.25, 0);
      m.add(roseBand);
      return m;
    };

    const mkShortThigh = (side) => {
      const m = this._createSegmentMesh(0.063, 0.084, matShorts, 10, 1.06, 1.02);
      const stripe = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(0.012, 0.78, 0.042)), matTitanium);
      stripe.position.set(side * 0.072, 0.02, 0);
      m.add(stripe);
      const cuffRose = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(0.014, 0.055, 0.052)), matRose);
      cuffRose.position.set(side * 0.068, 0.36, 0);
      m.add(cuffRose);
      return m;
    };

    const mkLowerLeg = () => {
      const m = this._createSegmentMesh(0.041, 0.055, matSock, 10, 0.96, 1.08);
      // Thin electric-rose crew sock cuff stripe
      const cuff = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(0.048, 0.049, 0.055, 10)), matRose);
      cuff.position.set(0, 0.14, 0);
      m.add(cuff);
      return m;
    };

    this._limbSegments = [
      { a: NODE_INDEX.chest,     b: NODE_INDEX.head,      hipOffsetX: 0,      mesh: this._createSegmentMesh(0.050, 0.062, matJersey, 10) },
      { a: NODE_INDEX.shoulderL, b: NODE_INDEX.elbowL,    hipOffsetX: 0,      mesh: mkUpperSleeve(matJersey) },
      { a: NODE_INDEX.shoulderR, b: NODE_INDEX.elbowR,    hipOffsetX: 0,      mesh: mkUpperSleeve(matJersey) },
      { a: NODE_INDEX.elbowL,    b: NODE_INDEX.handL,     hipOffsetX: 0,      mesh: mkLowerSleeve(matJersey) },
      { a: NODE_INDEX.elbowR,    b: NODE_INDEX.handR,     hipOffsetX: 0,      mesh: mkLowerSleeve(matJersey) },
      { a: NODE_INDEX.pelvis,    b: NODE_INDEX.kneeL,     hipOffsetX:  0.110, mesh: mkShortThigh(1) },
      { a: NODE_INDEX.pelvis,    b: NODE_INDEX.kneeR,     hipOffsetX: -0.110, mesh: mkShortThigh(-1) },
      { a: NODE_INDEX.kneeL,     b: NODE_INDEX.footL,     hipOffsetX: 0,      mesh: mkLowerLeg() },
      { a: NODE_INDEX.kneeR,     b: NODE_INDEX.footR,     hipOffsetX: 0,      mesh: mkLowerLeg() },
    ];
    for (const seg of this._limbSegments) {
      root.add(seg.mesh);
    }

    // Shoulder/collar armor caps placed in their own group so FPV crash cam hides them cleanly
    const shoulderCapsGroup = new THREE.Group();
    shoulderCapsGroup.name = 'RagdollShoulderCaps';
    root.add(shoulderCapsGroup);
    this.shoulderCapsGroup = shoulderCapsGroup;

    // Joint armor caps (shoulders, carbon elbows w/ rose trim, MTB gloves w/ knuckles, knee/shin guards w/ pivot dots)
    const mkCap = (obj, nodeName, parentGroup = root, parentSegIdx = -1) => {
      obj.castShadow = true;
      parentGroup.add(obj);
      return { index: NODE_INDEX[nodeName], mesh: obj, parentSegIdx };
    };

    const shoulderGeo = this._trackGeo(new THREE.SphereGeometry(0.066, 10, 8));
    shoulderGeo.scale(0.98, 0.86, 1.06);

    const mkElbowCap = () => {
      const g = new THREE.Group();
      const shell = new THREE.Mesh(this._trackGeo(new THREE.CapsuleGeometry(0.044, 0.046, 4, 10)), matArmorCarbon);
      shell.scale.set(0.92, 1.0, 1.06);
      shell.castShadow = true;
      g.add(shell);
      const roseTrim = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(0.056, 0.010, 0.018)), matRose);
      roseTrim.position.set(0, 0.012, 0.044);
      g.add(roseTrim);
      return g;
    };

    const mkGloveCap = () => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(this._trackGeo(new THREE.CapsuleGeometry(0.029, 0.038, 4, 10)), matGloveShoe);
      base.rotation.x = Math.PI * 0.5;
      base.scale.set(1.18, 0.78, 1.0);
      base.castShadow = true;
      g.add(base);
      const knuckle = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(0.054, 0.014, 0.018)), matArmorSlate);
      knuckle.position.set(0, 0.020, 0.014);
      g.add(knuckle);
      const cuffTab = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(0.036, 0.008, 0.012)), matRose);
      cuffTab.position.set(0, 0.018, -0.026);
      g.add(cuffTab);
      return g;
    };

    const mkKneeCap = () => {
      const g = new THREE.Group();
      const cup = new THREE.Mesh(this._trackGeo(new THREE.CapsuleGeometry(0.050, 0.058, 4, 10)), matArmorCarbon);
      cup.scale.set(0.96, 1.0, 1.06);
      cup.castShadow = true;
      g.add(cup);
      const shinDeflector = new THREE.Mesh(this._trackGeo(new THREE.BoxGeometry(0.058, 0.092, 0.022)), matArmorCarbon);
      shinDeflector.position.set(0, 0.068, 0.038);
      g.add(shinDeflector);
      const roseDotGeo = this._trackGeo(new THREE.CylinderGeometry(0.011, 0.011, 0.010, 8));
      roseDotGeo.rotateZ(Math.PI * 0.5);
      const dotL = new THREE.Mesh(roseDotGeo, matRose);
      dotL.position.set(0.048, 0.0, 0.0);
      g.add(dotL);
      const dotR = new THREE.Mesh(roseDotGeo, matRose);
      dotR.position.set(-0.048, 0.0, 0.0);
      g.add(dotR);
      return g;
    };

    // parentSegIdx aligns armor caps with their parent limb segment instead of torsoGroup
    this._jointCaps = [
      mkCap(new THREE.Mesh(shoulderGeo, matTitanium), 'shoulderL', shoulderCapsGroup, -1),
      mkCap(new THREE.Mesh(shoulderGeo, matTitanium), 'shoulderR', shoulderCapsGroup, -1),
      mkCap(mkElbowCap(), 'elbowL', root, 1),
      mkCap(mkElbowCap(), 'elbowR', root, 2),
      mkCap(mkGloveCap(), 'handL', root, 3),
      mkCap(mkGloveCap(), 'handR', root, 4),
      mkCap(mkKneeCap(), 'kneeL', root, 5),
      mkCap(mkKneeCap(), 'kneeR', root, 6),
    ];

    // Five Ten-style flat shoes: dark suede upper, contrast dark-titanium midsole, Stealth outsole & rose heel tab
    this._shoes = [];
    for (const footName of ['footL', 'footR']) {
      const shoeGroup = new THREE.Group();
      const upperGeo = this._trackGeo(new THREE.CapsuleGeometry(0.044, 0.125, 4, 10));
      upperGeo.rotateX(Math.PI * 0.5);
      upperGeo.scale(1.06, 0.72, 1.0);
      const upper = new THREE.Mesh(upperGeo, matGloveShoe);
      upper.castShadow = true;
      shoeGroup.add(upper);

      // Contrast dark-titanium midsole
      const midsoleGeo = this._trackGeo(new THREE.CylinderGeometry(0.048, 0.050, 0.016, 10));
      midsoleGeo.scale(1.02, 1.0, 2.08);
      const midsole = new THREE.Mesh(midsoleGeo, matMidsole);
      midsole.position.set(0, -0.020, 0.005);
      shoeGroup.add(midsole);

      // Stealth S1 dark rubber outsole
      const outsoleGeo = this._trackGeo(new THREE.CylinderGeometry(0.049, 0.051, 0.010, 10));
      outsoleGeo.scale(1.02, 1.0, 2.08);
      const outsole = new THREE.Mesh(outsoleGeo, matOutsole);
      outsole.position.set(0, -0.031, 0.005);
      shoeGroup.add(outsole);

      // Electric rose heel pull tab
      const heelGeo = this._trackGeo(new THREE.SphereGeometry(0.032, 10, 8));
      heelGeo.scale(1.05, 0.42, 0.48);
      const heel = new THREE.Mesh(heelGeo, matRose);
      heel.position.set(0, -0.002, -0.098);
      shoeGroup.add(heel);

      // Side titanium accent stripe
      const sideLight = new THREE.Mesh(this._trackGeo(new THREE.CylinderGeometry(0.006, 0.006, 0.072, 8)), matArmorLight);
      sideLight.rotation.x = Math.PI * 0.5;
      sideLight.position.set(footName === 'footL' ? 0.046 : -0.046, 0.0, 0.015);
      shoeGroup.add(sideLight);

      root.add(shoeGroup);
      this._shoes.push({
        kneeIdx: NODE_INDEX[footName === 'footL' ? 'kneeL' : 'kneeR'],
        footIdx: NODE_INDEX[footName],
        group: shoeGroup,
      });
    }

    return root;
  }

  _emitImpact(type, pos, intensity) {
    if (this._impactCount >= MAX_IMPACT_EVENTS_PER_STEP) return;
    const ev = this._impactPool[this._impactCount++];
    ev.type = type;
    ev.pos.copy(pos);
    ev.intensity = clamp(intensity, 0, 1);
    this._impactEvents.push(ev);
  }

  /**
   * Launches the rider ragdoll and detached 3-node bike frame into free ballistic tumble.
   * @param {object} params
   *   - bikePos: {x, y, z}
   *   - bikeQuat: {x, y, z, w} (or THREE.Quaternion)
   *   - velocity: {x, y, z}
   *   - impactNormal?: {x, z}
   *   - impactSpeed?: number
   *   - reason?: string
   *   - cameraMode?: string
   */
  eject(params = {}) {
    const bikePos = params.bikePos || { x: 0, y: 0, z: 0 };
    const bikeQuat = params.bikeQuat || { x: 0, y: 0, z: 0, w: 1 };
    const vel = params.velocity || { x: 0, y: 0, z: 12 };
    const impactNormal = params.impactNormal || { x: 0, z: 0 };
    const rawImpactSpeed = finiteOr(params.impactSpeed, 0);

    const vx = finiteOr(vel.x, 0);
    const vy = finiteOr(vel.y, 0);
    const vz = finiteOr(vel.z, 0);
    const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
    const impactScale = clamp(Math.max(rawImpactSpeed, speed * 0.65) / 16.0, 0.25, 1.5);

    this._tmpQuat.set(
      finiteOr(bikeQuat.x, 0),
      finiteOr(bikeQuat.y, 0),
      finiteOr(bikeQuat.z, 0),
      finiteOr(bikeQuat.w, 1)
    );
    this._tmpQuat.normalize();

    // Forward/up/right basis of bike at crash instant
    this._tmpForward.set(0, 0, 1).applyQuaternion(this._tmpQuat).normalize();
    this._tmpUp.set(0, 1, 0).applyQuaternion(this._tmpQuat).normalize();
    this._tmpRight.set(1, 0, 0).applyQuaternion(this._tmpQuat).normalize();

    const bx = finiteOr(bikePos.x, 0);
    const by = finiteOr(bikePos.y, 0);
    const bz = finiteOr(bikePos.z, 0);

    this._ejectOriginX = bx;
    this._ejectOriginZ = bz;
    this.active = true;
    this.elapsed = 0;
    this.accumulator = 0;
    this.flightDistanceM = 0;
    this.reason = typeof params.reason === 'string' ? params.reason : 'crash';
    const isLowside = this.reason.includes('СРЫВ ПЕРЕДА') || this.reason.includes('ВОБЛИНГ');
    this.cameraMode = typeof params.cameraMode === 'string' ? params.cameraMode : 'chase';
    this._impactEvents.length = 0;
    this._impactCount = 0;

    // Slight lateral kick away from impact normal if provided
    const inx = finiteOr(impactNormal.x, 0);
    const inz = finiteOr(impactNormal.z, 0);
    const nLen = Math.sqrt(inx * inx + inz * inz);
    const kickX = (nLen > 0.01 ? (inx / nLen) * 1.15 * impactScale : 0) * (isLowside ? 1.55 : 1.0);
    const kickZ = nLen > 0.01 ? (inz / nLen) * 1.15 * impactScale : 0;

    // Over-The-Bars (OTB) ejection profile:
    // Rider inherits 0.95..1.15x forward velocity + upward pop 2.4..4.6 m/s + forward tumble spin
    // Lateral slips (lowside) reduce OTB pitch/pop and amplify lateral slide impulse.
    const riderFwdMult = 0.95 + Math.min(0.20, impactScale * 0.14);
    const riderPopY = clamp(2.4 + impactScale * 1.5, 2.4, 4.6) * (isLowside ? 0.55 : 1.0);

    const baseRx = vx * riderFwdMult + kickX * 0.5;
    const baseRy = Math.max(vy * 0.65, 0) + riderPopY;
    const baseRz = vz * riderFwdMult + kickZ * 0.5;

    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i];
      node.pos.set(node.localX, node.localY, node.localZ)
        .applyQuaternion(this._tmpQuat)
        .add(this._tmpV0.set(bx, by, bz));

      // Prevent spawning beneath terrain
      if (this.track && typeof this.track.getSurfaceAt === 'function') {
        const surf = this.track.getSurfaceAt(node.pos.x, node.pos.z);
        const minY = finiteOr(surf?.y, -Infinity) + node.radius;
        if (node.pos.y < minY) node.pos.y = minY;
      }

      // Per-node tumble angular velocity kick (stronger forward-over pitch on head/chest/hands)
      const relY = node.localY - 0.95; // pivot roughly around pelvis/hips
      const pitchKick = 3.8 * (0.65 + impactScale * 0.55) * (isLowside ? 0.45 : 1.0); // rad/s over-the-bars
      const yawKick = ((i % 2 === 0 ? 1 : -1) * 0.35 + (inx * 0.45)) * impactScale;

      let nvx = baseRx + this._tmpForward.x * (relY * pitchKick) + this._tmpRight.x * (node.localZ * yawKick);
      let nvy = baseRy + this._tmpUp.y * Math.max(0, relY) * 1.15 - this._tmpForward.y * (relY * 0.4);
      let nvz = baseRz + this._tmpForward.z * (relY * pitchKick) + this._tmpRight.z * (node.localZ * yawKick);

      // Extra forward/upward flail on hands and feet for unmistakable separation
      if (node.name === 'handL' || node.name === 'handR') {
        nvx += this._tmpForward.x * 1.8;
        nvz += this._tmpForward.z * 1.8;
        nvy += 0.85;
      } else if (node.name === 'footL' || node.name === 'footR') {
        nvx -= this._tmpForward.x * 1.2;
        nvz -= this._tmpForward.z * 1.2;
        nvy += 0.35;
      } else if (node.name === 'head') {
        nvx += this._tmpForward.x * 1.4;
        nvz += this._tmpForward.z * 1.4;
      }

      node.prevPos.set(
        node.pos.x - nvx * FIXED_DT,
        node.pos.y - nvy * FIXED_DT,
        node.pos.z - nvz * FIXED_DT
      );
      node.lastImpactTime = this._simTime - IMPACT_COOLDOWN_SEC;
      node.grounded = false;
    }

    // Detached 3-node bike frame: lower forward speed (0.55..0.75x) + sideways/pitch tumble impulse
    const bikeFwdMult = 0.55 + clamp(0.20 * (1 - Math.min(1, impactScale * 0.6)), 0, 0.20);
    const bikePopY = clamp(1.35 + impactScale * 0.95, 1.35, 2.8);
    const bikeSideSign = inx !== 0 ? (inx > 0 ? -1 : 1) : (Math.sin(bx * 1.7 + bz * 0.9) >= 0 ? 1 : -1);

    const baseBx = vx * bikeFwdMult + this._tmpRight.x * bikeSideSign * 1.35 + kickX * 0.8;
    const baseBy = Math.max(vy * 0.45, 0) + bikePopY;
    const baseBz = vz * bikeFwdMult + this._tmpRight.z * bikeSideSign * 1.35 + kickZ * 0.8;

    for (let i = 0; i < this.bikeNodes.length; i++) {
      const bn = this.bikeNodes[i];
      bn.pos.set(bn.localX, bn.localY, bn.localZ)
        .applyQuaternion(this._tmpQuat)
        .add(this._tmpV0.set(bx, by, bz));

      if (this.track && typeof this.track.getSurfaceAt === 'function') {
        const surf = this.track.getSurfaceAt(bn.pos.x, bn.pos.z);
        const minY = finiteOr(surf?.y, -Infinity) + bn.radius;
        if (bn.pos.y < minY) bn.pos.y = minY;
      }

      // Give bike crisp end-over-end & lateral tumble distinct from rider
      let bvx = baseBx;
      let bvy = baseBy;
      let bvz = baseBz;
      if (bn.name === 'frontAxle') {
        bvy -= 0.95;
        bvx += this._tmpRight.x * bikeSideSign * 0.9;
        bvz += this._tmpRight.z * bikeSideSign * 0.9;
      } else if (bn.name === 'rearAxle') {
        bvy += 1.85;
        bvx -= this._tmpRight.x * bikeSideSign * 0.9;
        bvz -= this._tmpRight.z * bikeSideSign * 0.9;
      } else if (bn.name === 'topTube') {
        bvx += this._tmpForward.x * 1.2 + this._tmpRight.x * bikeSideSign * 1.5;
        bvz += this._tmpForward.z * 1.2 + this._tmpRight.z * bikeSideSign * 1.5;
        bvy += 0.35;
      }

      bn.prevPos.set(
        bn.pos.x - bvx * FIXED_DT,
        bn.pos.y - bvy * FIXED_DT,
        bn.pos.z - bvz * FIXED_DT
      );
      bn.lastImpactTime = this._simTime - IMPACT_COOLDOWN_SEC;
      bn.grounded = false;
    }

    this.root.visible = true;
    this.headGroup.visible = this.headVisible;
    this._syncRiderMeshes();
    this._syncOutputs();
  }

  _stepPhysics() {
    this._simTime += FIXED_DT;
    const gdt2 = GRAVITY_Y * FIXED_DT * FIXED_DT;

    // 1. Verlet integration for rider nodes
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      let dx = (n.pos.x - n.prevPos.x) * AIR_DAMPING;
      let dy = (n.pos.y - n.prevPos.y) * AIR_DAMPING;
      let dz = (n.pos.z - n.prevPos.z) * AIR_DAMPING;

      // Low-speed sleep bleed when resting on terrain to stop micro-jitter
      if (n.grounded) {
        const spSq = (dx * dx + dy * dy + dz * dz) / (FIXED_DT * FIXED_DT);
        if (spSq < SLEEP_SPEED_THRESHOLD * SLEEP_SPEED_THRESHOLD) {
          dx *= 0.35;
          dy *= 0.35;
          dz *= 0.35;
        }
      }

      n.prevPos.copy(n.pos);
      n.pos.x += dx;
      n.pos.y += dy + gdt2;
      n.pos.z += dz;
      n.grounded = false;
    }

    // 2. Verlet integration for detached 3-node bike frame
    for (let i = 0; i < this.bikeNodes.length; i++) {
      const b = this.bikeNodes[i];
      let dx = (b.pos.x - b.prevPos.x) * AIR_DAMPING;
      let dy = (b.pos.y - b.prevPos.y) * AIR_DAMPING;
      let dz = (b.pos.z - b.prevPos.z) * AIR_DAMPING;

      if (b.grounded) {
        const spSq = (dx * dx + dy * dy + dz * dz) / (FIXED_DT * FIXED_DT);
        if (spSq < SLEEP_SPEED_THRESHOLD * SLEEP_SPEED_THRESHOLD) {
          dx *= 0.35;
          dy *= 0.35;
          dz *= 0.35;
        }
      }

      b.prevPos.copy(b.pos);
      b.pos.x += dx;
      b.pos.y += dy + gdt2;
      b.pos.z += dz;
      b.grounded = false;
    }

    // 3. Constraint relaxation & terrain/obstacle projection (10 iterations)
    for (let iter = 0; iter < SOLVER_ITERATIONS; iter++) {
      this._solveRiderConstraints();
      this._solveBikeConstraints();

      // Collide on every iteration so constraints never push nodes underground
      const emitNow = (iter === 0);
      this._collideRiderEnvironment(emitNow);
      this._collideBikeEnvironment(emitNow);
    }
  }

  _solveRiderConstraints() {
    for (let k = 0; k < RIDER_CONSTRAINTS.length; k++) {
      const c = RIDER_CONSTRAINTS[k];
      const a = this.nodes[c.i];
      const b = this.nodes[c.j];

      const dx = b.pos.x - a.pos.x;
      const dy = b.pos.y - a.pos.y;
      const dz = b.pos.z - a.pos.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq < 1e-8) continue;

      const dist = Math.sqrt(distSq);
      if (c.isMin && dist >= c.rest) continue;

      const diff = (dist - c.rest) / dist;
      const invSum = a.invMass + b.invMass;
      if (invSum <= 0) continue;

      const scale = diff * c.stiffness / invSum;
      const wa = a.invMass * scale;
      const wb = b.invMass * scale;

      a.pos.x += dx * wa;
      a.pos.y += dy * wa;
      a.pos.z += dz * wa;
      b.pos.x -= dx * wb;
      b.pos.y -= dy * wb;
      b.pos.z -= dz * wb;
    }
  }

  _solveBikeConstraints() {
    for (let k = 0; k < BIKE_CONSTRAINTS.length; k++) {
      const c = BIKE_CONSTRAINTS[k];
      const a = this.bikeNodes[c.i];
      const b = this.bikeNodes[c.j];

      const dx = b.pos.x - a.pos.x;
      const dy = b.pos.y - a.pos.y;
      const dz = b.pos.z - a.pos.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq < 1e-8) continue;

      const dist = Math.sqrt(distSq);
      const diff = (dist - c.rest) / dist;
      const invSum = a.invMass + b.invMass;
      const scale = diff / invSum;

      a.pos.x += dx * (a.invMass * scale);
      a.pos.y += dy * (a.invMass * scale);
      a.pos.z += dz * (a.invMass * scale);
      b.pos.x -= dx * (b.invMass * scale);
      b.pos.y -= dy * (b.invMass * scale);
      b.pos.z -= dz * (b.invMass * scale);
    }
  }

  _collideNodeTerrain(node, restitution, friction, emitType, emitNow) {
    if (!this.track || typeof this.track.getSurfaceAt !== 'function') return;
    const surf = this.track.getSurfaceAt(node.pos.x, node.pos.z);
    if (!surf) return;

    const minY = finiteOr(surf.y, -Infinity) + node.radius;
    if (node.pos.y >= minY) return;

    const nx = finiteOr(surf.nx, 0);
    const ny = finiteOr(surf.ny, 1);
    const nz = finiteOr(surf.nz, 0);
    const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    const unx = nx / nLen;
    const uny = ny / nLen;
    const unz = nz / nLen;

    // Velocity before projection (per step)
    const vx = node.pos.x - node.prevPos.x;
    const vy = node.pos.y - node.prevPos.y;
    const vz = node.pos.z - node.prevPos.z;

    // Project up onto surface
    const pen = minY - node.pos.y;
    node.pos.y = minY;
    // Slight normal bias helps slopes slide smoothly
    node.pos.x += unx * pen * 0.12;
    node.pos.z += unz * pen * 0.12;
    node.grounded = true;

    const vn = vx * unx + vy * uny + vz * unz;
    if (vn < 0) {
      const tx = vx - unx * vn;
      const ty = vy - uny * vn;
      const tz = vz - unz * vn;

      const bounce = -vn * restitution;
      const nVx = tx * friction + unx * bounce;
      const nVy = ty * friction + uny * bounce;
      const nVz = tz * friction + unz * bounce;

      node.prevPos.x = node.pos.x - nVx;
      node.prevPos.y = node.pos.y - nVy;
      node.prevPos.z = node.pos.z - nVz;

      if (emitNow) {
        const normalSpeed = Math.abs(vn) / FIXED_DT;
        if (normalSpeed > IMPACT_SPEED_THRESHOLD && this._simTime - node.lastImpactTime >= IMPACT_COOLDOWN_SEC) {
          node.lastImpactTime = this._simTime;
          const intensity = clamp((normalSpeed - IMPACT_SPEED_THRESHOLD) / 14.0, 0.08, 1.0);
          this._emitImpact(emitType, node.pos, intensity);
        }
      }
    }
  }

  _collideNodeObstacles(node, emitType, emitNow) {
    if (!this.track) return;
    if (!Number.isFinite(node.pos.x) || !Number.isFinite(node.pos.y) || !Number.isFinite(node.pos.z)) return;
    const list = gatherCollidersNear(this.track, node.pos.x, node.pos.z, OBSTACLE_SEARCH_RADIUS, this._nearbyColliders);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c) continue;
      const cx = finiteOr(c.x, NaN);
      const cz = finiteOr(c.z, NaN);
      const cRadius = finiteOr(c.radius, 0.35);
      if (!Number.isFinite(cx) || !Number.isFinite(cz) || !Number.isFinite(cRadius) || cRadius <= 0) continue;
      const cHeight = finiteOr(c.height, 4.0);
      const cGround = finiteOr(c.groundY, -1000);
      if (cGround > -900 && node.pos.y > cGround + cHeight) continue;

      const dx = node.pos.x - cx;
      const dz = node.pos.z - cz;
      const minDist = node.radius + cRadius;
      const d2 = dx * dx + dz * dz;
      if (d2 >= minDist * minDist || d2 < 1e-8) continue;

      const d = Math.sqrt(d2);
      const nx = dx / d;
      const nz = dz / d;
      const push = minDist - d;

      const vx = node.pos.x - node.prevPos.x;
      const vz = node.pos.z - node.prevPos.z;
      node.pos.x += nx * push;
      node.pos.z += nz * push;

      const vn = vx * nx + vz * nz;
      if (vn < 0) {
        const bounce = -vn * 0.32;
        const tx = vx - nx * vn;
        const tz = vz - nz * vn;
        node.prevPos.x = node.pos.x - (tx * 0.72 + nx * bounce);
        node.prevPos.z = node.pos.z - (tz * 0.72 + nz * bounce);

        if (emitNow) {
          const normalSpeed = Math.abs(vn) / FIXED_DT;
          if (normalSpeed > IMPACT_SPEED_THRESHOLD && this._simTime - node.lastImpactTime >= IMPACT_COOLDOWN_SEC) {
            node.lastImpactTime = this._simTime;
            const intensity = clamp((normalSpeed - IMPACT_SPEED_THRESHOLD) / 14.0, 0.12, 1.0);
            this._emitImpact(emitType, node.pos, intensity);
          }
        }
      }
    }
  }

  _collideRiderEnvironment(emitNow) {
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      this._collideNodeTerrain(n, GROUND_RESTITUTION, GROUND_FRICTION, 'body', emitNow);
      // Collide torso/head/pelvis against nearby trees/boulders/posts
      if (i <= 2) {
        this._collideNodeObstacles(n, 'body', emitNow);
      }
    }
  }

  _collideBikeEnvironment(emitNow) {
    for (let i = 0; i < this.bikeNodes.length; i++) {
      const b = this.bikeNodes[i];
      this._collideNodeTerrain(b, BIKE_RESTITUTION, BIKE_FRICTION, 'bike', emitNow);
      this._collideNodeObstacles(b, 'bike', emitNow);
    }
  }

  _orientSegment(mesh, posA, posB) {
    this._tmpV0.addVectors(posA, posB).multiplyScalar(0.5);
    this._tmpV1.subVectors(posB, posA);
    const len = this._tmpV1.length();
    if (len < 1e-4) {
      mesh.visible = false;
      return;
    }
    mesh.visible = true;
    mesh.position.copy(this._tmpV0);
    mesh.scale.set(1, len, 1);
    this._tmpV1.multiplyScalar(1 / len);
    mesh.quaternion.setFromUnitVectors(this._upAxis, this._tmpV1);
  }

  _syncRiderMeshes() {
    const pelvis = this.nodes[NODE_INDEX.pelvis].pos;
    const chest = this.nodes[NODE_INDEX.chest].pos;
    const head = this.nodes[NODE_INDEX.head].pos;
    const shL = this.nodes[NODE_INDEX.shoulderL].pos;
    const shR = this.nodes[NODE_INDEX.shoulderR].pos;

    // Stable right-handed torso orthonormal basis (+X = rider left, +Y = up, +Z = forward):
    //   up      = normalize(chest - pelvis)
    //   right   = normalize(shoulderL - shoulderR) (+X is rider left)
    //   forward = normalize(cross(right, up))      (+X × +Y = +Z)
    //   right   = normalize(cross(up, forward))    (+Y × +Z = +X)
    this._tmpUp.subVectors(chest, pelvis);
    if (this._tmpUp.lengthSq() < 1e-6 || !Number.isFinite(this._tmpUp.lengthSq())) this._tmpUp.set(0, 1, 0);
    else this._tmpUp.normalize();

    this._tmpRight.subVectors(shL, shR);
    if (this._tmpRight.lengthSq() < 1e-6 || !Number.isFinite(this._tmpRight.lengthSq())) this._tmpRight.set(1, 0, 0);
    else this._tmpRight.normalize();

    this._tmpForward.crossVectors(this._tmpRight, this._tmpUp);
    if (this._tmpForward.lengthSq() < 1e-6 || !Number.isFinite(this._tmpForward.lengthSq())) this._tmpForward.set(0, 0, 1);
    else this._tmpForward.normalize();

    // Re-orthogonalize right (+X) so basis matrix is strictly right-handed orthonormal (det = +1)
    this._tmpRight.crossVectors(this._tmpUp, this._tmpForward);
    if (this._tmpRight.lengthSq() < 1e-6 || !Number.isFinite(this._tmpRight.lengthSq())) this._tmpRight.set(1, 0, 0);
    else this._tmpRight.normalize();
    this._tmpTorsoRight.copy(this._tmpRight);

    this._tmpMatrix.makeBasis(this._tmpRight, this._tmpUp, this._tmpForward);
    this._tmpQuat.setFromRotationMatrix(this._tmpMatrix);

    // Position torso group centered slightly above midpoint between pelvis & chest
    this._tmpV0.lerpVectors(pelvis, chest, 0.56);
    if (Number.isFinite(this._tmpV0.x) && Number.isFinite(this._tmpV0.y) && Number.isFinite(this._tmpV0.z)) {
      this.torsoGroup.position.copy(this._tmpV0);
    }
    if (
      Number.isFinite(this._tmpQuat.x) &&
      Number.isFinite(this._tmpQuat.y) &&
      Number.isFinite(this._tmpQuat.z) &&
      Number.isFinite(this._tmpQuat.w)
    ) {
      this.torsoGroup.quaternion.copy(this._tmpQuat);
    }

    // Head basis uses neck direction (+Y) with torso forward (+Z):
    //   hRight  = normalize(cross(headUp, torsoFwd)) (+Y × +Z = +X)
    //   headFwd = normalize(cross(hRight, headUp))   (+X × +Y = +Z, out the visor)
    if (Number.isFinite(head.x) && Number.isFinite(head.y) && Number.isFinite(head.z)) {
      this.headGroup.position.copy(head);
    }
    this._tmpV2.subVectors(head, chest);
    const neckLenSq = this._tmpV2.lengthSq();
    if (neckLenSq > 1e-6 && Number.isFinite(neckLenSq)) {
      this._tmpV2.normalize();
      this._tmpRight.crossVectors(this._tmpV2, this._tmpForward);
      const hRightLenSq = this._tmpRight.lengthSq();
      if (hRightLenSq > 1e-5 && Number.isFinite(hRightLenSq)) {
        this._tmpRight.normalize();
        const headFwd = this._tmpV1.crossVectors(this._tmpRight, this._tmpV2);
        const hFwdLenSq = headFwd.lengthSq();
        if (hFwdLenSq > 1e-6 && Number.isFinite(hFwdLenSq)) {
          headFwd.normalize();
          this._tmpMatrix.makeBasis(this._tmpRight, this._tmpV2, headFwd);
          this._tmpQuat.setFromRotationMatrix(this._tmpMatrix);
          if (
            Number.isFinite(this._tmpQuat.x) &&
            Number.isFinite(this._tmpQuat.y) &&
            Number.isFinite(this._tmpQuat.z) &&
            Number.isFinite(this._tmpQuat.w)
          ) {
            this.headGroup.quaternion.copy(this._tmpQuat);
          }
        }
      } else if (
        Number.isFinite(this._tmpQuat.x) &&
        Number.isFinite(this._tmpQuat.y) &&
        Number.isFinite(this._tmpQuat.z) &&
        Number.isFinite(this._tmpQuat.w)
      ) {
        this.headGroup.quaternion.copy(this._tmpQuat);
      }
    } else if (
      Number.isFinite(this._tmpQuat.x) &&
      Number.isFinite(this._tmpQuat.y) &&
      Number.isFinite(this._tmpQuat.z) &&
      Number.isFinite(this._tmpQuat.w)
    ) {
      this.headGroup.quaternion.copy(this._tmpQuat);
    }
    this.headGroup.visible = this.headVisible;
    if (this.shoulderCapsGroup) {
      this.shoulderCapsGroup.visible = this.headVisible;
    }
    if (this._limbSegments && this._limbSegments[0] && this._limbSegments[0].mesh) {
      this._limbSegments[0].mesh.visible = this.headVisible;
    }

    // Stretch limb segments between Verlet nodes (offset thighs to ±0.110m hip sockets)
    for (let i = 0; i < this._limbSegments.length; i++) {
      const seg = this._limbSegments[i];
      if (seg.hipOffsetX) {
        this._tmpHipOffset.copy(this.nodes[seg.a].pos).addScaledVector(this._tmpTorsoRight, seg.hipOffsetX);
        this._orientSegment(seg.mesh, this._tmpHipOffset, this.nodes[seg.b].pos);
      } else {
        this._orientSegment(seg.mesh, this.nodes[seg.a].pos, this.nodes[seg.b].pos);
      }
    }

    // Joint armor caps (elbows, gloves & knees follow parent limb segment quaternion; shoulders follow torso)
    for (let i = 0; i < this._jointCaps.length; i++) {
      const cap = this._jointCaps[i];
      cap.mesh.position.copy(this.nodes[cap.index].pos);
      if (cap.parentSegIdx >= 0 && cap.parentSegIdx < this._limbSegments.length) {
        cap.mesh.quaternion.copy(this._limbSegments[cap.parentSegIdx].mesh.quaternion);
      } else {
        cap.mesh.quaternion.copy(this.torsoGroup.quaternion);
      }
    }

    // Shoes aligned cleanly along shin axis (+Y) with torso forward hint so shoes never spin arbitrarily
    this._tmpV2.set(0, 0, 1).applyQuaternion(this.torsoGroup.quaternion);
    for (let i = 0; i < this._shoes.length; i++) {
      const sh = this._shoes[i];
      const foot = this.nodes[sh.footIdx].pos;
      const knee = this.nodes[sh.kneeIdx].pos;
      sh.group.position.copy(foot);
      this._tmpUp.subVectors(knee, foot);
      if (this._tmpUp.lengthSq() > 1e-6) {
        this._tmpUp.normalize();
        // Project torso forward orthogonal to shin (+Y) to keep toe pointing naturally forward
        this._tmpForward.copy(this._tmpV2).addScaledVector(this._tmpUp, -this._tmpV2.dot(this._tmpUp));
        if (this._tmpForward.lengthSq() < 1e-5) {
          this._tmpForward.set(1, 0, 0).applyQuaternion(this.torsoGroup.quaternion);
          this._tmpForward.addScaledVector(this._tmpUp, -this._tmpForward.dot(this._tmpUp));
        }
        if (this._tmpForward.lengthSq() > 1e-6) {
          this._tmpForward.normalize();
          this._tmpRight.crossVectors(this._tmpUp, this._tmpForward);
          if (this._tmpRight.lengthSq() > 1e-6) this._tmpRight.normalize();
          else this._tmpRight.set(1, 0, 0);
          this._tmpMatrix.makeBasis(this._tmpRight, this._tmpUp, this._tmpForward);
          sh.group.quaternion.setFromRotationMatrix(this._tmpMatrix);
        } else {
          sh.group.quaternion.setFromUnitVectors(this._upAxis, this._tmpUp);
        }
      }
    }
  }

  _syncBikeRig(bikeRig) {
    const front = this.bikeNodes[0].pos;
    const rear = this.bikeNodes[1].pos;
    const top = this.bikeNodes[2].pos;

    // axleMid = center between rear & front axles
    this._tmpV0.addVectors(front, rear).multiplyScalar(0.5);
    this._tmpForward.subVectors(front, rear);
    if (this._tmpForward.lengthSq() < 1e-6) this._tmpForward.set(0, 0, 1);
    else this._tmpForward.normalize();

    // Gram-Schmidt up from topTube - axleMid
    this._tmpUp.subVectors(top, this._tmpV0);
    const dot = this._tmpUp.dot(this._tmpForward);
    this._tmpUp.addScaledVector(this._tmpForward, -dot);
    if (this._tmpUp.lengthSq() < 1e-6) this._tmpUp.set(0, 1, 0);
    else this._tmpUp.normalize();

    // Right-handed Y-up, +Z forward => +X = cross(up, forward)
    this._tmpRight.crossVectors(this._tmpUp, this._tmpForward);
    if (this._tmpRight.lengthSq() > 1e-6) this._tmpRight.normalize();
    else this._tmpRight.set(1, 0, 0);
    this._tmpMatrix.makeBasis(this._tmpRight, this._tmpUp, this._tmpForward);
    this._tmpQuat.setFromRotationMatrix(this._tmpMatrix);

    // Local bike origin sits WHEEL_RADIUS below axleMid along local down
    this._tmpV1.copy(this._tmpV0).addScaledVector(this._tmpUp, -WHEEL_RADIUS);

    if (bikeRig && bikeRig.group && bikeRig.group.position && bikeRig.group.quaternion) {
      bikeRig.group.position.copy(this._tmpV1);
      bikeRig.group.quaternion.copy(this._tmpQuat);
    }

    this._state.bikePos.copy(this._tmpV1);
    this._cameraPose.bikePos.copy(this._tmpV1);
  }

  _syncOutputs() {
    const pelvis = this.nodes[NODE_INDEX.pelvis];
    const chest = this.nodes[NODE_INDEX.chest];
    const head = this.nodes[NODE_INDEX.head];

    const dx = pelvis.pos.x - this._ejectOriginX;
    const dz = pelvis.pos.z - this._ejectOriginZ;
    this.flightDistanceM = Math.sqrt(dx * dx + dz * dz);

    const vx = (pelvis.pos.x - pelvis.prevPos.x) / FIXED_DT;
    const vy = (pelvis.pos.y - pelvis.prevPos.y) / FIXED_DT;
    const vz = (pelvis.pos.z - pelvis.prevPos.z) / FIXED_DT;
    const speedMs = Math.sqrt(vx * vx + vy * vy + vz * vz);

    this._tmpForward.set(0, 0, 1).applyQuaternion(this.headGroup.quaternion).normalize();
    this._tmpUp.set(0, 1, 0).applyQuaternion(this.headGroup.quaternion).normalize();

    this._state.active = this.active;
    this._state.elapsed = finiteOr(this.elapsed, 0);
    this._state.flightDistanceM = finiteOr(this.flightDistanceM, 0);
    this._state.reason = this.reason;
    this._state.speedMs = Number.isFinite(speedMs) ? speedMs : 0;
    if (Number.isFinite(pelvis.pos.x) && Number.isFinite(pelvis.pos.y) && Number.isFinite(pelvis.pos.z)) {
      this._state.pelvisPos.copy(pelvis.pos);
    }
    if (Number.isFinite(chest.pos.x) && Number.isFinite(chest.pos.y) && Number.isFinite(chest.pos.z)) {
      this._state.chestPos.copy(chest.pos);
    }
    if (Number.isFinite(head.pos.x) && Number.isFinite(head.pos.y) && Number.isFinite(head.pos.z)) {
      this._state.headPos.copy(head.pos);
    }
    this._state.headQuat.copy(this.headGroup.quaternion);
    this._state.headForward.copy(this._tmpForward);
    this._state.headUp.copy(this._tmpUp);

    this._cameraPose.active = this.active;
    this._cameraPose.elapsed = finiteOr(this.elapsed, 0);
    this._cameraPose.flightDistanceM = finiteOr(this.flightDistanceM, 0);
    if (Number.isFinite(pelvis.pos.x) && Number.isFinite(pelvis.pos.y) && Number.isFinite(pelvis.pos.z)) {
      this._cameraPose.pelvisPos.copy(pelvis.pos);
    }
    if (Number.isFinite(chest.pos.x) && Number.isFinite(chest.pos.y) && Number.isFinite(chest.pos.z)) {
      this._cameraPose.chestPos.copy(chest.pos);
    }
    if (Number.isFinite(head.pos.x) && Number.isFinite(head.pos.y) && Number.isFinite(head.pos.z)) {
      this._cameraPose.headPos.copy(head.pos);
    }
    const hq = this.headGroup.quaternion;
    if (Number.isFinite(hq.x) && Number.isFinite(hq.y) && Number.isFinite(hq.z) && Number.isFinite(hq.w)) {
      this._cameraPose.headQuat.copy(hq);
    }
    if (Number.isFinite(this._tmpForward.x) && Number.isFinite(this._tmpForward.y) && Number.isFinite(this._tmpForward.z)) {
      this._cameraPose.headForward.copy(this._tmpForward);
    }
    if (Number.isFinite(this._tmpUp.x) && Number.isFinite(this._tmpUp.y) && Number.isFinite(this._tmpUp.z)) {
      this._cameraPose.headUp.copy(this._tmpUp);
    }
  }

  /**
   * Advances Verlet ragdoll & detached bike tumble physics using a fixed 1/60s accumulator.
   * @param {number} dt - Frame delta in seconds
   * @param {object} [bikeRig] - Optional bike assembly whose .group transform is updated directly
   * @returns {object} Pre-allocated state object (do not retain across frames)
   */
  update(dt, bikeRig = null) {
    this._impactEvents.length = 0;
    this._impactCount = 0;

    if (!this.active) {
      this._state.active = false;
      return this._state;
    }

    const clampedDt = clamp(finiteOr(dt, 0), 0, MAX_FRAME_DT);
    this.elapsed += clampedDt;
    this.accumulator += clampedDt;

    while (this.accumulator >= FIXED_DT) {
      this._stepPhysics();
      this.accumulator -= FIXED_DT;
    }

    this._syncRiderMeshes();
    this._syncBikeRig(bikeRig);
    this._syncOutputs();
    return this._state;
  }

  /**
   * Returns pre-allocated camera pose snapshot for Chase / FPV crash cameras.
   */
  getCameraPose() {
    return this._cameraPose;
  }

  /**
   * Updates the active track reference used for terrain and obstacle collisions.
   * @param {object|null} track - DownhillTerrainTrack instance
   */
  setTrack(track) {
    this.track = track || null;
    this._track = this.track;
  }

  /**
   * Toggles helmet and shoulder/collar armor cap visibility so FPV crash camera has an
   * unobstructed view past the rider's flailing arms without shoulder bricks or helmet clipping.
   */
  setHeadVisible(visible) {
    this.headVisible = Boolean(visible);
    if (this.headGroup) {
      this.headGroup.visible = this.active && this.headVisible;
    }
    if (this.shoulderCapsGroup) {
      this.shoulderCapsGroup.visible = this.active && this.headVisible;
    }
    if (this._limbSegments && this._limbSegments[0] && this._limbSegments[0].mesh) {
      this._limbSegments[0].mesh.visible = this.active && this.headVisible;
    }
  }

  isActive() {
    return this.active;
  }

  reset() {
    this.active = false;
    this.elapsed = 0;
    this.accumulator = 0;
    this.flightDistanceM = 0;
    this.reason = '';
    this._impactEvents.length = 0;
    this._impactCount = 0;
    this.root.visible = false;
    this._state.active = false;
    this._state.elapsed = 0;
    this._state.flightDistanceM = 0;
    this._state.speedMs = 0;
    this._state.reason = '';
    this._cameraPose.active = false;
    this._cameraPose.elapsed = 0;
    this._cameraPose.flightDistanceM = 0;
  }

  dispose() {
    this.reset();
    if (this.root && this.root.parent && typeof this.root.parent.remove === 'function') {
      this.root.parent.remove(this.root);
    }
    for (const g of this._disposables.geometries) {
      if (g && typeof g.dispose === 'function') g.dispose();
    }
    for (const m of this._disposables.materials) {
      if (m && typeof m.dispose === 'function') m.dispose();
    }
    for (const t of this._disposables.textures) {
      if (t && typeof t.dispose === 'function') t.dispose();
    }
    this._disposables.geometries.length = 0;
    this._disposables.materials.length = 0;
    this._disposables.textures.length = 0;
  }
}
