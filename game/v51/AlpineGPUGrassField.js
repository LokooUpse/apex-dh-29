// ═══════════════════════════════════════════════════════════════════════════════
// APEX DH-29 // AlpineGPUGrassField (v51)
// Single-draw-call GPU Instanced Alpine Grass Field for Three.js r178 WebGPU + TSL.
// Features:
//   - Custom 5-vertex tapered curved grass blade (0 alpha-test, 0 overdraw)
//   - Rolling bike-centered toroidal world-snapped grid (zero pop-in across 2.4km)
//   - 64x64 RGBA8 linear-filtered height + exclusion DataTexture updated lazily
//     (zero grass on dirt racing line, bridges, water/creek, kickers, wallrides, cliffs)
//   - Multi-octave alpine wind gusts + real-time front & rear tire radial bending
//   - Root-to-tip AO, olive-emerald/straw variation & golden-hour backlit SSS
//   - Quality presets: low (off), medium (10k), high (22k), ultra (40k)
//   - Clean no-op disable on Legacy WebGLRenderer
// ═══════════════════════════════════════════════════════════════════════════════

import { getTSLModules } from '../TSLMaterialUtils.js';

const WHEEL_RADIUS = 0.365;
const HALF_WHEELBASE_FALLBACK = 0.640;

const QUALITY_TIERS = {
  low:    { enabled: false, count: 0,     span: 36, mapSize: 0  },
  medium: { enabled: true,  count: 3600,  span: 36, mapSize: 48 }, // 3600 tufts = 10,800 fine blades
  high:   { enabled: true,  count: 7500,  span: 42, mapSize: 64 }, // 7500 tufts = 22,500 fine blades
  ultra:  { enabled: true,  count: 13500, span: 50, mapSize: 64 }, // 13500 tufts = 40,500 fine blades
};

const MAX_BLADES = QUALITY_TIERS.ultra.count;
const MAX_MAP_SIZE = 64;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstepJS(edge0, edge1, x) {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2JS(ix, iz) {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2JS(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2JS(ix, iz);
  const b = hash2JS(ix + 1, iz);
  const c = hash2JS(ix, iz + 1);
  const d = hash2JS(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildBladeGeometry(THREE) {
  // v55.1: Slender 3-blade natural alpine grass tuft (9 triangles, fine 2.2cm blades, 16-26cm tall)
  // Eliminates giant cartoon origami spikes while multiplying visual blade density 3x per instance.
  const blades = [
    { angle: 0.0,   offX:  0.000, offZ:  0.014, w: 0.022, h: 0.25, curve: 0.095 },
    { angle: 2.15,  offX: -0.018, offZ: -0.010, w: 0.020, h: 0.20, curve: 0.085 },
    { angle: 4.25,  offX:  0.019, offZ: -0.009, w: 0.018, h: 0.15, curve: 0.072 },
  ];

  const posList = [];
  const normList = [];
  const htList = [];
  const idxList = [];

  for (let b = 0; b < blades.length; b++) {
    const { angle, offX, offZ, w, h, curve } = blades[b];
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const base = b * 5;

    const pts = [
      [-w * 0.50, 0.0,      0.0],
      [ w * 0.50, 0.0,      0.0],
      [-w * 0.30, h * 0.54, curve * 0.38],
      [ w * 0.30, h * 0.54, curve * 0.38],
      [ 0.0,      h,        curve],
    ];
    const nrms = [
      [-0.22, 0.35, 0.91],
      [ 0.22, 0.35, 0.91],
      [-0.16, 0.52, 0.84],
      [ 0.16, 0.52, 0.84],
      [ 0.00, 0.72, 0.69],
    ];
    const hts = [0.0, 0.0, 0.54, 0.54, 1.0];

    for (let i = 0; i < 5; i++) {
      const [lx, ly, lz] = pts[i];
      posList.push(lx * ca - lz * sa + offX, ly, lx * sa + lz * ca + offZ);
      const [nx, ny, nz] = nrms[i];
      normList.push(nx * ca - nz * sa, ny, nx * sa + nz * ca);
      htList.push(hts[i]);
    }
    idxList.push(
      base + 0, base + 1, base + 2,
      base + 1, base + 3, base + 2,
      base + 2, base + 3, base + 4
    );
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(posList), 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normList), 3));
  geom.setAttribute('aHeightT', new THREE.BufferAttribute(new Float32Array(htList), 1));
  geom.setIndex(idxList);
  return geom;
}

export class AlpineGPUGrassField {
  constructor(THREE, scene, options = {}) {
    this.THREE = THREE;
    this.scene = scene;
    this.quality = options.quality || 'high';
    this.track = null;
    this.disposed = false;

    this._tslMods = getTSLModules();
    this.supported = Boolean(
      this._tslMods?.webgpuMod?.MeshStandardNodeMaterial &&
      this._tslMods?.tslMod
    );

    if (!this.supported) {
      console.info('[AlpineGPUGrassField] Disabled on Legacy WebGL');
      return;
    }

    this._surfScratch = {};
    this._tmpFront = new THREE.Vector3();
    this._tmpRear = new THREE.Vector3();

    this._mapSize = MAX_MAP_SIZE;
    this._mapData = new Uint8Array(this._mapSize * this._mapSize * 4);
    this._heightTmp = new Float32Array(this._mapSize * this._mapSize);
    this._maskTmp = new Float32Array(this._mapSize * this._mapSize);
    this._slopeTmp = new Float32Array(this._mapSize * this._mapSize);
    this._sunlitTmp = new Float32Array(this._mapSize * this._mapSize);

    this._heightMaskTex = new THREE.DataTexture(
      this._mapData,
      this._mapSize,
      this._mapSize,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this._heightMaskTex.wrapS = THREE.ClampToEdgeWrapping;
    this._heightMaskTex.wrapT = THREE.ClampToEdgeWrapping;
    this._heightMaskTex.minFilter = THREE.LinearFilter;
    this._heightMaskTex.magFilter = THREE.LinearFilter;
    this._heightMaskTex.generateMipmaps = false;
    this._heightMaskTex.needsUpdate = true;

    this._lastMapOriginX = NaN;
    this._lastMapOriginZ = NaN;
    this._forceMapRefresh = true;
    this._currentSpan = QUALITY_TIERS.high.span;
    this._currentCount = QUALITY_TIERS.high.count;
    this._activeEnabled = true;

    this._initMeshAndMaterial(options);
    this.setQuality(this.quality);
  }

  _initMeshAndMaterial(options) {
    const { THREE } = this;
    const { MeshStandardNodeMaterial } = this._tslMods.webgpuMod;
    const { tslMod } = this._tslMods;
    const {
      uniform, texture, attribute, positionLocal, positionWorld, cameraPosition,
      Fn, vec2, vec3, vec4, float,
      sin, cos, floor, fract, dot, mix, clamp: tClamp, smoothstep, pow, abs, max, length, normalize
    } = tslMod;

    // Uniforms
    this._uTime = uniform(0.0);
    this._uWindStrength = uniform(1.0);
    this._uSunDir = uniform(
      options.sunDir ? options.sunDir.clone().normalize() : new THREE.Vector3(0.58, 0.28, 0.76).normalize()
    );
    this._uSunColor = uniform(
      options.sunColor ? options.sunColor.clone() : new THREE.Color('#ffd196')
    );
    this._uPatchOrigin = uniform(new THREE.Vector2(0, 0));
    this._uPatchSpan = uniform(this._currentSpan);
    this._uMapOrigin = uniform(new THREE.Vector2(-24, -24));
    this._uMapSpan = uniform(this._currentSpan);
    this._uMinY = uniform(-10.0);
    this._uSpanY = uniform(20.0);
    this._uBikeXZ = uniform(new THREE.Vector2(0, 0));
    this._uFrontWheel = uniform(new THREE.Vector4(0, -999, 0, 0.44));
    this._uRearWheel = uniform(new THREE.Vector4(0, -999, 0, 0.48));
    this._uBikeSpeed = uniform(0.0);

    // Deterministic per-instance seed attribute (u, v in [0,1), yaw, height/color hash)
    const rng = mulberry32(29051);
    const seedArray = new Float32Array(MAX_BLADES * 4);
    const side = Math.ceil(Math.sqrt(MAX_BLADES));
    for (let i = 0; i < MAX_BLADES; i++) {
      const gx = i % side;
      const gz = Math.floor(i / side);
      const u = (gx + rng()) / side;
      const v = (gz + rng()) / side;
      const yaw = rng() * Math.PI * 2.0;
      const hash = rng();
      const o = i * 4;
      seedArray[o]     = u;
      seedArray[o + 1] = v;
      seedArray[o + 2] = yaw;
      seedArray[o + 3] = hash;
    }

    const bladeGeo = buildBladeGeometry(THREE);
    bladeGeo.setAttribute('aBladeSeed', new THREE.InstancedBufferAttribute(seedArray, 4));
    this._geometry = bladeGeo;

    // Attributes
    const aHeightT = attribute('aHeightT', 'float');
    const aBladeSeed = attribute('aBladeSeed', 'vec4');

    // Deterministic 2D hash for stable world-space micro-jitter
    const hash2 = Fn(([p]) => {
      const h1 = fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
      const h2 = fract(sin(dot(p, vec2(269.5, 183.3))).mul(43758.5453));
      return vec2(h1, h2);
    });

    // Tire radial push helper (vertical gate prevents airborne bike from flattening grass)
    const computeTirePush = Fn(([bladeXZ, yGround, wheelVec4]) => {
      const d = bladeXZ.sub(wheelVec4.xz);
      const dist = max(length(d), 0.001);
      const rad = wheelVec4.w;
      const radialPush = smoothstep(rad, 0.0, dist);
      const vertGate = smoothstep(1.15, 0.15, abs(yGround.sub(wheelVec4.y)));
      const push = radialPush.mul(vertGate);
      const dir = d.div(dist);
      return vec3(
        dir.x.mul(push).mul(0.42),
        push.mul(-0.62),
        dir.y.mul(push).mul(0.42)
      );
    });

    // Toroidal world-snapped blade position (zero swimming, zero popping)
    const span = this._uPatchSpan;
    const baseCellXZ = aBladeSeed.xy.mul(span);
    const wrappedXZ = fract(baseCellXZ.sub(this._uPatchOrigin).div(span)).sub(0.5).mul(span).add(this._uPatchOrigin);
    const cellKey = floor(wrappedXZ.mul(2.5));
    const jitter = hash2(cellKey).sub(0.5).mul(0.42);
    const worldXZ = wrappedXZ.add(jitter);

    // Sample CPU-updated height/mask/slope/sunlit DataTexture in vertex shader using .level(0) (WGSL-safe!)
    const uvMap = tClamp(worldXZ.sub(this._uMapOrigin).div(this._uMapSpan), vec2(0.008, 0.008), vec2(0.992, 0.992));
    const mapSample = texture(this._heightMaskTex, uvMap).level(0);
    const yGround = this._uMinY.add(mapSample.r.mul(this._uSpanY)).sub(0.05);
    const spawnMask = mapSample.g;
    const slopeOk = mapSample.b;
    const sunlitFactor = mapSample.a;

    // Smooth radial distance fade near patch edges
    const distFromBike = length(worldXZ.sub(this._uBikeXZ));
    const radialFade = smoothstep(span.mul(0.48), span.mul(0.30), distFromBike);

    // World-space clump field drives coherent height tufts & cool-vs-warm meadow patches
    const clumpN1 = sin(worldXZ.x.mul(0.55).add(worldXZ.y.mul(0.41)))
      .mul(cos(worldXZ.x.mul(0.33).sub(worldXZ.y.mul(0.62))))
      .mul(0.5).add(0.5);
    const clumpN2 = fract(sin(dot(floor(worldXZ.mul(0.85)), vec2(41.3, 289.7))).mul(43758.5453));
    const clumpFactor = mix(clumpN1, clumpN2, 0.42);

    // Multi-tier height stratification (branchless WGSL/WebGL2-safe):
    //   ~42% short dense ground tufts (0.42–0.72x)
    //   ~43% mid meadow blades        (0.85–1.18x)
    //   ~15% tall wild stalks/tufts   (1.28–1.68x)
    const bladeHash = aBladeSeed.w;
    const tierHash = fract(bladeHash.mul(13.71).add(clumpFactor.mul(0.55)));
    const hShort = mix(0.55, 0.80, bladeHash);
    const hMid   = mix(0.82, 1.06, bladeHash);
    const hTall  = mix(1.08, 1.28, bladeHash);
    const isMid  = smoothstep(0.40, 0.48, tierHash);
    const isTall = smoothstep(0.84, 0.92, tierHash);
    const clumpBoost = mix(0.80, 1.12, clumpFactor);
    const heightVar = mix(mix(hShort, hMid, isMid), hTall, isTall).mul(clumpBoost);
    const widthVar = mix(0.82, 1.12, bladeHash).mul(mix(1.04, 0.84, isTall));

    // v53.1: Per-blade world-space edge noise dithering (breaks up coarse DataTexture texels)
    const eN1 = sin(worldXZ.x.mul(0.83).add(worldXZ.y.mul(0.67))).mul(0.5).add(0.5);
    const eN2 = cos(worldXZ.x.mul(1.91).sub(worldXZ.y.mul(1.57))).mul(0.5).add(0.5);
    const eN3 = hash2(floor(worldXZ.mul(1.65))).x;
    const edgeNoise = eN1.mul(0.42).add(eN2.mul(0.33)).add(eN3.mul(0.25));

    const edgeField = spawnMask.mul(slopeOk);
    const edgeJitter = edgeNoise.sub(0.5).mul(0.52);
    const edgeDither = smoothstep(0.06, 0.88, tClamp(edgeField.add(edgeJitter), 0.0, 1.0));
    const edgeHeightTaper = pow(max(edgeDither, 0.0001), 0.72).mul(mix(0.32, 1.0, edgeDither));
    const edgeWidthTaper = mix(0.48, 1.0, edgeDither);
    const hardGate = smoothstep(0.01, 0.14, spawnMask).mul(smoothstep(0.01, 0.16, slopeOk));
    const bladeScale = edgeDither.mul(hardGate).mul(radialFade);
    const bladeHeightScale = edgeHeightTaper.mul(hardGate).mul(radialFade);
    const bladeWidthScale = edgeWidthTaper.mul(hardGate).mul(radialFade);

    // Per-blade lean/droop bend variance & subtle lateral splay
    const bend = aHeightT.mul(aHeightT);
    const leanHash = fract(aBladeSeed.z.mul(0.3183).add(bladeHash.mul(7.13)));
    const leanVar = mix(0.45, 2.35, leanHash).mul(mix(0.85, 1.38, isTall));
    const splayX = mix(-0.08, 0.08, fract(leanHash.mul(5.37))).mul(bend).mul(bladeScale);

    // Local blade rotation & scaling (tapered height near edge, fuller pioneer width)
    const yaw = aBladeSeed.z;
    const cY = cos(yaw);
    const sY = sin(yaw);
    const lx = positionLocal.x.mul(bladeWidthScale).mul(widthVar).add(splayX);
    const ly = positionLocal.y.mul(bladeHeightScale).mul(heightVar).sub(bend.mul(leanVar).mul(0.032).mul(bladeHeightScale));
    const lz = positionLocal.z.mul(bladeHeightScale).mul(leanVar);
    const rotX = lx.mul(cY).sub(lz.mul(sY));
    const rotZ = lx.mul(sY).add(lz.mul(cY));

    // Multi-octave alpine wind gusts (bends upper blade proportional to heightT^2)
    const g1 = sin(worldXZ.x.mul(0.11).add(worldXZ.y.mul(0.07)).add(this._uTime.mul(1.35)));
    const g2 = sin(worldXZ.x.mul(0.37).sub(worldXZ.y.mul(0.29)).add(this._uTime.mul(2.6))).mul(0.45);
    const g3 = sin(worldXZ.x.mul(1.65).add(this._uTime.mul(5.6)).add(bladeHash.mul(6.283))).mul(0.16);
    const windAmt = this._uWindStrength.mul(0.15).mul(bend).mul(bladeScale);
    const windX = g1.add(g2).add(g3).mul(windAmt);
    const windZ = g1.mul(0.42).sub(g2.mul(0.65)).mul(windAmt);

    // Front + rear tire flattening & outward bending
    const speedBoost = mix(0.85, 1.28, tClamp(this._uBikeSpeed.div(18.0), 0.0, 1.0));
    const frontDisp = computeTirePush(worldXZ, yGround, this._uFrontWheel);
    const rearDisp = computeTirePush(worldXZ, yGround, this._uRearWheel);
    const tireDisp = frontDisp.add(rearDisp).mul(speedBoost).mul(aHeightT).mul(bladeScale);

    const finalPos = vec3(
      worldXZ.x.add(rotX).add(windX).add(tireDisp.x),
      yGround.add(ly).add(tireDisp.y),
      worldXZ.y.add(rotZ).add(windZ).add(tireDisp.z)
    );

    // Fragment shading (v53.1): rich alpine linear-RGB palette calibrated so shadowed bank grass
    // stays readable meadow/forest green instead of crushing to near-black.
    const heightAO = mix(0.86, 1.05, tClamp(heightVar.sub(0.42).div(1.26), 0.0, 1.0));
    const ao = mix(0.24, 0.95, smoothstep(0.0, 0.68, aHeightT)).mul(heightAO);

    const rootCol = mix(vec3(0.0120, 0.0250, 0.0100), vec3(0.0190, 0.0360, 0.0140), clumpFactor);
    const midCool = vec3(0.0240, 0.0540, 0.0200);
    const midWarm = mix(vec3(0.0340, 0.0640, 0.0200), vec3(0.0480, 0.0780, 0.0240), bladeHash);
    const midCol  = mix(midCool, midWarm, smoothstep(0.22, 0.78, clumpFactor));

    const tipCool   = vec3(0.0620, 0.0980, 0.0320);
    const tipOchreA = vec3(0.0880, 0.1120, 0.0340);
    const tipOchreB = vec3(0.1280, 0.1360, 0.0420);
    const tipWarm   = mix(tipOchreA, tipOchreB, smoothstep(0.58, 0.96, bladeHash).mul(mix(0.40, 0.95, isTall)));
    const tipCol    = mix(tipCool, tipWarm, smoothstep(0.20, 0.80, clumpFactor));

    const bladeCol = mix(
      rootCol,
      mix(midCol, tipCol, smoothstep(0.45, 1.0, aHeightT)),
      smoothstep(0.0, 0.60, aHeightT)
    );

    const viewDir = normalize(positionWorld.sub(cameraPosition));
    const backlit = pow(max(tClamp(dot(viewDir, this._uSunDir), 0.0, 1.0), 0.0001), 4.2);
    const sunlitGate = smoothstep(0.14, 0.48, sunlitFactor);
    const sssTint = mix(vec3(0.45, 0.52, 0.14), this._uSunColor, 0.45);
    const sss = sssTint.mul(backlit.mul(aHeightT).mul(sunlitGate).mul(0.038));

    // Subtle cool sky-bounce fill strictly for shadowed bank blades
    const shadeMask = float(1.0).sub(sunlitGate);
    const shadeBounce = vec3(0.022, 0.056, 0.026).mul(shadeMask).mul(mix(0.35, 1.0, aHeightT)).mul(0.24);

    const material = new MeshStandardNodeMaterial({
      roughness: 0.78,
      metalness: 0.0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.38,
    });
    material.positionNode = finalPos;
    material.colorNode = bladeCol.mul(ao);
    material.roughnessNode = mix(0.90, 0.68, aHeightT);
    material.emissiveNode = sss.add(shadeBounce);
    this._material = material;

    // Single InstancedMesh at world origin (identity transform — shader outputs world coords)
    const mesh = new THREE.InstancedMesh(bladeGeo, material, MAX_BLADES);
    mesh.name = 'AlpineGPUGrassField';
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;

    const identity = new THREE.Matrix4();
    for (let i = 0; i < MAX_BLADES; i++) {
      mesh.setMatrixAt(i, identity);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = this._currentCount;

    this._mesh = mesh;
    this.scene.add(mesh);
  }

  setQuality(quality) {
    this.quality = quality || 'high';
    if (!this.supported || !this._mesh) return;
    const tier = QUALITY_TIERS[this.quality] || QUALITY_TIERS.high;
    this._activeEnabled = Boolean(tier.enabled);
    this._currentCount = tier.count;
    this._currentSpan = tier.span;
    this._mesh.visible = this._activeEnabled;
    if (this._activeEnabled) {
      this._mesh.count = tier.count;
      this._uPatchSpan.value = tier.span;
      this._uMapSpan.value = tier.span;
      this._forceMapRefresh = true;
    }
  }

  setAtmosphere(sunDir, sunColor) {
    if (!this.supported) return;
    if (sunDir && this._uSunDir) {
      this._uSunDir.value.copy(sunDir).normalize();
      this._forceMapRefresh = true;
    }
    if (sunColor && this._uSunColor) {
      this._uSunColor.value.copy(sunColor);
    }
  }

  onTrackLoaded(track, opts = {}) {
    this.track = track || null;
    if (!this.supported) return;
    if (opts.sunDir || opts.sunColor) {
      this.setAtmosphere(opts.sunDir, opts.sunColor);
    }
    this._lastMapOriginX = NaN;
    this._lastMapOriginZ = NaN;
    this._forceMapRefresh = true;
  }

  _refreshHeightMaskMap(centerX, centerZ) {
    if (!this.track || typeof this.track.sampleSurface !== 'function') return;

    const N = this._mapSize;
    const span = this._currentSpan;
    const halfSpan = span * 0.5;
    const originX = centerX - halfSpan;
    const originZ = centerZ - halfSpan;
    const step = span / (N - 1);

    const bz = this.track.bridgeZone || null;
    const surf = this._surfScratch;
    const hArr = this._heightTmp;
    const mArr = this._maskTmp;
    const sArr = this._slopeTmp;
    const lArr = this._sunlitTmp;
    const sunDir = this._uSunDir.value;

    let minY = Infinity;
    let maxY = -Infinity;

    for (let iz = 0; iz < N; iz++) {
      const wz = originZ + iz * step;
      const inBridgeCreekZ = bz
        ? Math.abs(wz - bz.creekZ) < (bz.halfWidth || 3.5) + 3.4
        : false;
      const rowOff = iz * N;
      for (let ix = 0; ix < N; ix++) {
        const wx = originX + ix * step;
        this.track.sampleSurface(wx, wz, surf);
        const y = Number.isFinite(surf.y) ? surf.y : 0;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        // Exclude dirt racing line, wood features, bridges, rocks, and creek water,
        // while breaking up the shoulder edge organically with 2-octave noise & tuft clusters.
        let mask = 0.0;
        const hw = Number.isFinite(surf.halfWidth) ? surf.halfWidth : 2.6;
        const dist = Number.isFinite(surf.distFromCenter) ? surf.distFromCenter : hw + 2.0;
        const inCreekBed = inBridgeCreekZ && bz && y <= (bz.creekY + 1.45);
        const isEligibleEdge =
          surf.featureKind === 'none' &&
          !inCreekBed &&
          (
            (!surf.onTrack && surf.surface === 'offtrack') ||
            (surf.surface === 'dirt' && dist >= hw + 0.14)
          );

        if (isEligibleEdge) {
          const edgeN1 = valueNoise2JS(wx * 0.22, wz * 0.22);
          const edgeN2 = valueNoise2JS(wx * 0.68 + 19.3, wz * 0.68 - 11.7);
          const edgeN3 = valueNoise2JS(wx * 1.65 - 7.4, wz * 1.65 + 31.1);
          const edgeNoise = (edgeN1 * 0.50 + edgeN2 * 0.32 + edgeN3 * 0.18 - 0.5) * 1.65;
          // Keep trail dirt & inner eroded shoulder completely clean
          mask = smoothstepJS(hw + 0.95, hw + 2.85, dist - edgeNoise);

          // Coherent alpine meadow patches (no isolated single spikes on bare soil)
          const meadowN = valueNoise2JS(wx * 0.18 - 41.2, wz * 0.18 + 13.8) * 0.65
            + valueNoise2JS(wx * 0.52 + 5.7, wz * 0.52 - 27.4) * 0.35;
          mask *= smoothstepJS(0.34, 0.62, meadowN);
        }

        const nx = Number.isFinite(surf.nx) ? surf.nx : 0.0;
        const ny = Number.isFinite(surf.ny) ? surf.ny : 1.0;
        const nz = Number.isFinite(surf.nz) ? surf.nz : 0.0;
        // v55.1: Synchronized with AlpineTerrainMaterial rock cutoff (ny < 0.84 is exposed granite/cutbank)
        // Guarantees ZERO grass ever sprouts from rocky cliffs or steep dirt walls.
        const slopeNoise = (valueNoise2JS(wx * 0.45 + 3.1, wz * 0.45 - 9.7) - 0.5) * 0.07;
        const slopeOk = smoothstepJS(0.90, 0.96, ny + slopeNoise);
        const sunlit = clamp(nx * sunDir.x + ny * sunDir.y + nz * sunDir.z, 0.0, 1.0);

        const idx = rowOff + ix;
        hArr[idx] = y;
        mArr[idx] = mask;
        sArr[idx] = slopeOk;
        lArr[idx] = sunlit;
      }
    }

    if (!Number.isFinite(minY) || !Number.isFinite(maxY)) {
      minY = -5;
      maxY = 5;
    }
    const spanY = Math.max(1.0, maxY - minY);
    const invSpanY = 1.0 / spanY;
    const data = this._mapData;

    for (let i = 0; i < N * N; i++) {
      const o = i * 4;
      data[o]     = clamp(Math.round((hArr[i] - minY) * invSpanY * 255), 0, 255);
      data[o + 1] = clamp(Math.round(mArr[i] * 255), 0, 255);
      data[o + 2] = clamp(Math.round(sArr[i] * 255), 0, 255);
      data[o + 3] = clamp(Math.round(lArr[i] * 255), 0, 255);
    }

    this._uMinY.value = minY;
    this._uSpanY.value = spanY;
    this._uMapOrigin.value.set(originX, originZ);
    this._uMapSpan.value = span;
    this._heightMaskTex.needsUpdate = true;

    this._lastMapOriginX = centerX;
    this._lastMapOriginZ = centerZ;
    this._forceMapRefresh = false;
  }

  update(dt, bikeState, bikeRig, elapsedTime, windStrength = 1.0) {
    if (!this.supported || !this._activeEnabled || !this.track || !bikeState || this.disposed) return;

    this._uTime.value = Number.isFinite(elapsedTime) ? elapsedTime : (this._uTime.value + (dt || 0.016));
    this._uWindStrength.value = Number.isFinite(windStrength) ? windStrength : 1.0;

    const bx = Number(bikeState.x) || 0;
    const bz = Number(bikeState.z) || 0;
    const by = Number(bikeState.y) || 0;
    const speedMs = Number(bikeState.speedMs ?? ((Number(bikeState.speedKmh) || 0) / 3.6)) || 0;

    this._uBikeXZ.value.set(bx, bz);
    this._uBikeSpeed.value = speedMs;

    // Snap toroidal patch origin cleanly in world grid steps
    const snapStep = 2.0;
    const snapX = Math.floor(bx / snapStep) * snapStep;
    const snapZ = Math.floor(bz / snapStep) * snapStep;
    this._uPatchOrigin.value.set(snapX, snapZ);

    // Lazily refresh height/exclusion DataTexture only when bike moves >= 2.0m
    if (
      this._forceMapRefresh ||
      Number.isNaN(this._lastMapOriginX) ||
      Math.abs(snapX - this._lastMapOriginX) >= snapStep ||
      Math.abs(snapZ - this._lastMapOriginZ) >= snapStep
    ) {
      this._refreshHeightMaskMap(snapX, snapZ);
    }

    // Update front & rear tire world contact patches for real-time radial grass flattening
    const wheels = bikeRig?.parts?.wheels;
    if (wheels?.frontWheel && wheels?.rearWheel) {
      this._tmpFront.setFromMatrixPosition(wheels.frontWheel.matrixWorld);
      this._tmpRear.setFromMatrixPosition(wheels.rearWheel.matrixWorld);
      this._uFrontWheel.value.set(this._tmpFront.x, this._tmpFront.y - WHEEL_RADIUS, this._tmpFront.z, 0.44);
      this._uRearWheel.value.set(this._tmpRear.x, this._tmpRear.y - WHEEL_RADIUS, this._tmpRear.z, 0.48);
    } else {
      const yaw = Number(bikeState.yaw) || 0;
      const sx = Math.sin(yaw) * HALF_WHEELBASE_FALLBACK;
      const sz = Math.cos(yaw) * HALF_WHEELBASE_FALLBACK;
      this._uFrontWheel.value.set(bx + sx, by, bz + sz, 0.44);
      this._uRearWheel.value.set(bx - sx, by, bz - sz, 0.48);
    }
  }

  getStats() {
    return {
      supported: this.supported,
      enabled: Boolean(this.supported && this._activeEnabled),
      quality: this.quality,
      bladeCount: this._activeEnabled ? this._currentCount : 0,
      patchSpan: this._currentSpan,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this._mesh && this._mesh.parent) {
      this._mesh.parent.remove(this._mesh);
    }
    this._geometry?.dispose?.();
    this._material?.dispose?.();
    this._heightMaskTex?.dispose?.();
    this._mesh = null;
    this._geometry = null;
    this._material = null;
    this._heightMaskTex = null;
    this.track = null;
  }
}
