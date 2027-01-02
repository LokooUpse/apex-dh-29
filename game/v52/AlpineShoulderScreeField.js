// ═══════════════════════════════════════════════════════════════════════════════
// APEX DH-29 // AlpineShoulderScreeField (v52)
// Single-draw-call GPU Instanced Roadside Scree & Pine-Duff Clump Scatter
// for Three.js r178 WebGPU + TSL (WGSL-safe, 0 alpha-test, mobile-friendly).
// Features:
//   - Ultra-low-poly faceted stone/clump geometry (8 triangles, non-indexed)
//   - Rolling bike-centered 36m toroidal world-snapped patch (zero pop-in)
//   - 64x64 RGBA8 linear-filtered height + transition-strip DataTexture
//     updated lazily when bike moves >= 2.0m (reuses track.sampleSurface)
//   - Populates the bare transition strip (hw + 0.05m .. hw + 2.8m) between
//     the compacted dirt racing line and the grass/cutbank slopes
//   - Quality presets: low (off), medium (2k), high (3.5k), ultra (5k)
//   - Clean no-op disable on Legacy WebGLRenderer
// ═══════════════════════════════════════════════════════════════════════════════

import { getTSLModules } from '../TSLMaterialUtils.js';

const QUALITY_TIERS = {
  low:    { enabled: false, count: 0,    span: 36, mapSize: 0  },
  medium: { enabled: true,  count: 2000, span: 36, mapSize: 48 },
  high:   { enabled: true,  count: 3500, span: 36, mapSize: 64 },
  ultra:  { enabled: true,  count: 5000, span: 36, mapSize: 64 },
};

const MAX_ITEMS = QUALITY_TIERS.ultra.count;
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

/**
 * Faceted 8-triangle angular pebble / pine-duff clump (squashed asymmetric octahedron).
 * Non-indexed so every face has crisp flat shading for sunlit alpine scree readability.
 */
function buildScreeGeometry(THREE) {
  const r = 0.095;
  const h = 0.068;

  const pTop = [0.008, h, -0.006];
  const pBot = [0.0, -h * 0.45, 0.0];
  const pXP  = [r * 1.12, h * 0.14,  r * 0.12];
  const pZP  = [-r * 0.10, h * 0.18, r * 0.94];
  const pXN  = [-r * 0.96, h * 0.10, -r * 0.18];
  const pZN  = [r * 0.14, h * 0.08, -r * 1.05];

  const tris = [
    pTop, pZP, pXP,
    pTop, pXN, pZP,
    pTop, pZN, pXN,
    pTop, pXP, pZN,
    pBot, pXP, pZP,
    pBot, pZP, pXN,
    pBot, pXN, pZN,
    pBot, pZN, pXP,
  ];

  const positions = new Float32Array(tris.length * 3);
  for (let i = 0; i < tris.length; i++) {
    positions[i * 3]     = tris[i][0];
    positions[i * 3 + 1] = tris[i][1];
    positions[i * 3 + 2] = tris[i][2];
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

export class AlpineShoulderScreeField {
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
      console.info('[AlpineShoulderScreeField] Disabled on Legacy WebGL');
      return;
    }

    this._surfScratch = {};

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
      uniform, texture, attribute, positionLocal,
      Fn, vec2, vec3, float,
      sin, cos, floor, fract, dot, mix, clamp: tClamp, smoothstep, length
    } = tslMod;

    this._uSunDir = uniform(
      options.sunDir ? options.sunDir.clone().normalize() : new THREE.Vector3(0.58, 0.28, 0.76).normalize()
    );
    this._uPatchOrigin = uniform(new THREE.Vector2(0, 0));
    this._uPatchSpan = uniform(this._currentSpan);
    this._uMapOrigin = uniform(new THREE.Vector2(-18, -18));
    this._uMapSpan = uniform(this._currentSpan);
    this._uMinY = uniform(-10.0);
    this._uSpanY = uniform(20.0);
    this._uBikeXZ = uniform(new THREE.Vector2(0, 0));

    const rng = mulberry32(52041);
    const seedArray = new Float32Array(MAX_ITEMS * 4);
    const side = Math.ceil(Math.sqrt(MAX_ITEMS));
    for (let i = 0; i < MAX_ITEMS; i++) {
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

    const screeGeo = buildScreeGeometry(THREE);
    screeGeo.setAttribute('aScreeSeed', new THREE.InstancedBufferAttribute(seedArray, 4));
    this._geometry = screeGeo;

    const aScreeSeed = attribute('aScreeSeed', 'vec4');

    const hash2 = Fn(([p]) => {
      const h1 = fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
      const h2 = fract(sin(dot(p, vec2(269.5, 183.3))).mul(43758.5453));
      return vec2(h1, h2);
    });

    const span = this._uPatchSpan;
    const baseCellXZ = aScreeSeed.xy.mul(span);
    const wrappedXZ = fract(baseCellXZ.sub(this._uPatchOrigin).div(span)).sub(0.5).mul(span).add(this._uPatchOrigin);
    const cellKey = floor(wrappedXZ.mul(1.9));
    const jitter = hash2(cellKey).sub(0.5).mul(0.42);
    const worldXZ = wrappedXZ.add(jitter);

    const uvMap = tClamp(worldXZ.sub(this._uMapOrigin).div(this._uMapSpan), vec2(0.008, 0.008), vec2(0.992, 0.992));
    const mapSample = texture(this._heightMaskTex, uvMap).level(0);
    const yGround = this._uMinY.add(mapSample.r.mul(this._uSpanY)).sub(0.012);
    const spawnMask = mapSample.g;
    const slopeOk = mapSample.b;
    const sunlitFactor = mapSample.a;

    const distFromBike = length(worldXZ.sub(this._uBikeXZ));
    const radialFade = smoothstep(span.mul(0.49), span.mul(0.34), distFromBike);

    const itemHash = aScreeSeed.w;
    const isDuff = smoothstep(0.64, 0.72, itemHash);
    const baseScale = mix(0.62, 1.55, fract(itemHash.mul(7.31)));
    const visMask = smoothstep(0.08, 0.35, spawnMask).mul(slopeOk).mul(radialFade);
    const itemScale = baseScale.mul(visMask);

    const scaleX = itemScale.mul(mix(1.0, 1.48, isDuff));
    const scaleY = itemScale.mul(mix(1.0, 0.42, isDuff));
    const scaleZ = itemScale.mul(mix(mix(0.78, 1.24, fract(itemHash.mul(13.7))), 1.32, isDuff));

    const yaw = aScreeSeed.z;
    const cY = cos(yaw);
    const sY = sin(yaw);
    const lx = positionLocal.x.mul(scaleX);
    const ly = positionLocal.y.mul(scaleY);
    const lz = positionLocal.z.mul(scaleZ);
    const rotX = lx.mul(cY).sub(lz.mul(sY));
    const rotZ = lx.mul(sY).add(lz.mul(cY));

    const finalPos = vec3(
      worldXZ.x.add(rotX),
      yGround.add(ly),
      worldXZ.y.add(rotZ)
    );

    const stoneCool = vec3(0.28, 0.29, 0.30);
    const stoneWarm = vec3(0.38, 0.33, 0.26);
    const stoneCol = mix(stoneCool, stoneWarm, smoothstep(0.18, 0.58, itemHash));
    const duffCol = mix(vec3(0.145, 0.095, 0.056), vec3(0.215, 0.132, 0.068), fract(itemHash.mul(5.17)));
    const baseCol = mix(stoneCol, duffCol, isDuff);
    const shadeMul = mix(0.68, 1.08, sunlitFactor);

    const material = new MeshStandardNodeMaterial({
      roughness: 0.90,
      metalness: 0.0,
      flatShading: true,
      envMapIntensity: 0.20,
    });
    material.positionNode = finalPos;
    material.colorNode = baseCol.mul(shadeMul);
    material.roughnessNode = mix(0.88, 0.96, isDuff);
    this._material = material;

    const mesh = new THREE.InstancedMesh(screeGeo, material, MAX_ITEMS);
    mesh.name = 'AlpineShoulderScreeField';
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;

    const identity = new THREE.Matrix4();
    for (let i = 0; i < MAX_ITEMS; i++) {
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

  setAtmosphere(sunDir) {
    if (!this.supported) return;
    if (sunDir && this._uSunDir) {
      this._uSunDir.value.copy(sunDir).normalize();
      this._forceMapRefresh = true;
    }
  }

  onTrackLoaded(track, opts = {}) {
    this.track = track || null;
    if (!this.supported) return;
    if (opts.sunDir) {
      this.setAtmosphere(opts.sunDir);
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

        let mask = 0.0;
        const inCreekBed = inBridgeCreekZ && bz && y <= (bz.creekY + 1.45);
        const isEligibleStrip =
          surf.featureKind === 'none' &&
          !inCreekBed &&
          surf.surface !== 'wallride' &&
          surf.surface !== 'bridge';

        if (isEligibleStrip) {
          const hw = Number.isFinite(surf.halfWidth) ? surf.halfWidth : 2.6;
          const dist = Number.isFinite(surf.distFromCenter) ? surf.distFromCenter : hw + 9.0;
          const innerFade = smoothstepJS(hw + 0.05, hw + 0.45, dist);
          const outerFade = 1.0 - smoothstepJS(hw + 1.95, hw + 2.80, dist);
          if (innerFade > 0 && outerFade > 0) {
            const clumpNoise = valueNoise2JS(wx * 0.65 + 7.1, wz * 0.65 - 3.9);
            const breakup = 0.55 + 0.45 * smoothstepJS(0.28, 0.78, clumpNoise);
            mask = innerFade * outerFade * breakup;
          }
        }

        const nx = Number.isFinite(surf.nx) ? surf.nx : 0.0;
        const ny = Number.isFinite(surf.ny) ? surf.ny : 1.0;
        const nz = Number.isFinite(surf.nz) ? surf.nz : 0.0;
        const slopeOk = smoothstepJS(0.32, 0.56, ny);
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

  update(_dt, bikeState) {
    if (!this.supported || !this._activeEnabled || !this.track || !bikeState || this.disposed) return;

    const bx = Number(bikeState.x) || 0;
    const bz = Number(bikeState.z) || 0;
    this._uBikeXZ.value.set(bx, bz);

    const snapStep = 2.0;
    const snapX = Math.floor(bx / snapStep) * snapStep;
    const snapZ = Math.floor(bz / snapStep) * snapStep;
    this._uPatchOrigin.value.set(snapX, snapZ);

    if (
      this._forceMapRefresh ||
      Number.isNaN(this._lastMapOriginX) ||
      Math.abs(snapX - this._lastMapOriginX) >= snapStep ||
      Math.abs(snapZ - this._lastMapOriginZ) >= snapStep
    ) {
      this._refreshHeightMaskMap(snapX, snapZ);
    }
  }

  getStats() {
    return {
      supported: this.supported,
      enabled: Boolean(this.supported && this._activeEnabled),
      quality: this.quality,
      itemCount: this._activeEnabled ? this._currentCount : 0,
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
