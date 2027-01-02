import { isNodeRendererActive } from './TSLMaterialUtils.js';
import { buildInstancedQuadGeometry, createForestMotesTSL, createFallingNeedlesTSL, createGodRaysTSL, createWindRibbonsTSL } from './TSLVfxShaders.js';
/**
 * TrailAtmosphereVFX.js
 * Persistent tire skidmarks, sunlit alpine forest motes, volumetric god-ray sun shafts,
 * and high-speed FPV wind ribbons.
 *
 * Zero bare 'three' imports — pass the THREE namespace into the constructor.
 * Coordinate system: APEX DH-29 bike faces +Z forward, +Y up.
 * Rear tire ground contact: local (0, 0.04, -0.64) in bikeRig.group or bikeRig.bikeRoot.
 */

const DEFAULT_SUN_DIR = { x: 0.58, y: 0.28, z: 0.76 };
const GOD_RAY_MIN_Z = 25;
const GOD_RAY_DEFAULT_MAX_Z = 2400;
const GOD_RAY_WRAP_SPAN = 148;

const WIND_RIBBON_VERT = /* glsl */ `
  attribute float aAlpha;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vLocalPos;
  varying vec4 vScreenPos;

  void main() {
    vUv = uv;
    vAlpha = aAlpha;
    vLocalPos = position;
    vec4 clipPos = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vScreenPos = clipPos;
    gl_Position = clipPos;
  }
`;

const WIND_RIBBON_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uGoldColor;
  uniform vec3 uRoseColor;
  uniform float uRoseMix;
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vLocalPos;
  varying vec4 vScreenPos;

  void main() {
    // Soft rushing air envelope: smooth peak tapering gently at both ends
    float longProfile = sin(clamp(vUv.y, 0.0, 1.0) * 3.14159265);
    float longFade = pow(max(longProfile, 0.0), 1.6);

    // Wider, softly feathered Gaussian + smoothstep lateral air-streak profile
    float halfSpan = mix(0.14, 0.50, longProfile);
    float distAcross = abs(vUv.x - 0.5) / max(halfSpan, 0.001);
    float gauss = exp(-distAcross * distAcross * 2.6);
    float edgeCut = 1.0 - smoothstep(0.35, 1.0, distAcross);
    float lateralFade = mix(edgeCut * edgeCut, gauss, 0.65);

    // Keep center trail and upper-center sky cleanly readable
    float upperMask = smoothstep(0.32, 1.50, vLocalPos.y);
    float centerMask = 1.0 - smoothstep(1.12, 2.22, abs(vLocalPos.x));
    float skyFade = 1.0 - upperMask * centerMask * 0.90;

    // Clean NDC radial periphery mask so streaks strictly hug screen edges
    vec2 ndcXY = vScreenPos.xy / max(vScreenPos.w, 0.0001);
    float peripheryMask = smoothstep(0.46, 0.80, length(ndcXY));

    // Airy cool-neutral mist silver-white tint with subtle soft highlight & faint edge blend at speed
    float edgeMask = smoothstep(0.28, 0.90, distAcross);
    vec3 coreCol = mix(uColor, uGoldColor, 0.28 + 0.20 * sin(vUv.y * 3.14159265));
    vec3 streakCol = mix(coreCol, uRoseColor, edgeMask * uRoseMix * 0.28);

    float alpha = longFade * lateralFade * skyFade * peripheryMask * vAlpha * uOpacity;
    if (alpha <= 0.001) discard;

    gl_FragColor = vec4(streakCol, alpha);
  }
`;

const MOTE_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute float aKind;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec3 uSunDir;
  uniform float uUltraBoost;
  varying vec3 vColor;
  varying float vPhase;
  varying float vKind;
  varying float vFade;
  varying float vMieWide;
  varying float vMieTight;

  void main() {
    vColor = color;
    vPhase = aPhase;
    vKind = aKind;

    vec3 drift = vec3(
      sin(uTime * 0.65 + aPhase * 1.7) * 0.16 + sin(uTime * 1.27 + aPhase * 3.1) * 0.06,
      cos(uTime * 0.53 + aPhase * 2.3) * 0.12 + sin(uTime * 0.97 + aPhase * 1.3) * 0.04,
      cos(uTime * 0.59 + aPhase * 1.1) * 0.16 + cos(uTime * 1.13 + aPhase * 2.7) * 0.06
    );
    vec4 worldPos = modelMatrix * vec4(position + drift, 1.0);
    vec4 mvPos = viewMatrix * worldPos;
    float dist = max(-mvPos.z, 0.1);

    vec3 viewVec = worldPos.xyz - cameraPosition;
    float viewLen = max(length(viewVec), 0.001);
    vec3 viewDir = viewVec / viewLen;
    vec3 sunDir = normalize(uSunDir);
    float cosTheta = clamp(dot(viewDir, sunDir), 0.0, 1.0);
    float mieWide = pow(max(cosTheta, 0.0001), 2.5);
    float mieTight = pow(max(cosTheta, 0.0001), 6.0);
    float backlit = 0.14 + mieWide * 0.58 + mieTight * 0.68;

    vMieWide = mieWide;
    vMieTight = mieTight;

    float shimmer = mix(0.72, 0.64, uUltraBoost) + mix(0.28, 0.36, uUltraBoost) * sin(uTime * 1.35 + aPhase);
    float nearFade = smoothstep(1.2, 2.8, dist);
    float farFade = 1.0 - smoothstep(8.5, 13.0, dist);
    float rayFade = 1.0 - smoothstep(0.18, 0.58, viewDir.y);

    vFade = shimmer * nearFade * farFade * rayFade * backlit;

    float sizeBoost = 1.0 + mieTight * 0.32 + uUltraBoost * 0.15;
    float basePx = aSize * sizeBoost * uPixelRatio * (150.0 / dist);
    gl_PointSize = vFade > 0.004 ? clamp(basePx, 1.2, 4.4) : 0.0;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const MOTE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uUltraBoost;
  varying vec3 vColor;
  varying float vPhase;
  varying float vKind;
  varying float vFade;
  varying float vMieWide;
  varying float vMieTight;

  void main() {
    if (vFade <= 0.002) discard;

    vec2 p = gl_PointCoord - 0.5;
    float alpha = 0.0;
    float core = 0.0;

    if (vKind < 0.5) {
      float r = length(p) * 2.0;
      if (r >= 1.0) discard;
      core = exp(-r * r * 6.5);
      float halo = pow(max(1.0 - r, 0.0001), 2.8);
      alpha = (core * 0.72 + halo * 0.28);
    } else {
      float ang = vPhase + uTime * (0.45 + 0.25 * sin(vPhase));
      float ca = cos(ang);
      float sa = sin(ang);
      vec2 rp = vec2(ca * p.x - sa * p.y, sa * p.x + ca * p.y);
      float along = abs(rp.x) / 0.44;
      float across = abs(rp.y) / 0.095;
      float shape = (1.0 - smoothstep(0.45, 1.0, along)) * (1.0 - smoothstep(0.25, 1.0, across));
      if (shape <= 0.002) discard;
      alpha = shape * 0.80;
    }

    vec3 offAxisCol = mix(vColor * 0.72, vec3(0.86, 0.66, 0.34), 0.35);
    vec3 flareCol = mix(vec3(1.0, 0.74, 0.28), vec3(1.0, 0.84, 0.48), core * 0.55);
    float colMix = clamp(vMieWide * 0.75 + vMieTight * 0.45, 0.0, 1.0);
    vec3 col = mix(offAxisCol, flareCol, colMix) * (1.0 + uUltraBoost * 0.18);

    float finalAlpha = clamp(alpha * vFade * uOpacity, 0.0, 0.45);
    if (finalAlpha <= 0.002) discard;
    gl_FragColor = vec4(col, finalAlpha);
  }
`;

const NEEDLE_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute float aFallSpeed;
  attribute float aDrift;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec3 uCameraPos;
  uniform vec3 uVolumeSize;
  varying vec3 vColor;
  varying float vPhase;
  varying float vFade;

  void main() {
    vColor = color;
    vPhase = aPhase;

    // Gentle downward spiral drift driven purely on GPU via uTime
    float spiralAng = aPhase + uTime * (0.95 + 0.35 * sin(aPhase * 1.7));
    vec3 p = position;
    p.x += sin(spiralAng) * aDrift + uTime * 0.22;
    p.z += cos(spiralAng * 0.83 + aPhase * 0.6) * aDrift + uTime * 0.14;
    p.y -= uTime * aFallSpeed;

    // Seamless camera-centered box wrap (~26m x 10m x 26m)
    vec3 halfBox = uVolumeSize * 0.5;
    vec3 rel = mod(p - uCameraPos + halfBox, uVolumeSize) - halfBox;
    vec3 worldPos = uCameraPos + rel;

    vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
    float dist = max(-mvPos.z, 0.1);

    // Smooth near/far distance fade, box-edge fade, and overhead zenith fade
    float nearFade = smoothstep(1.2, 3.2, dist);
    float farFade = 1.0 - smoothstep(9.0, 14.2, dist);
    vec3 viewVec = worldPos - cameraPosition;
    float viewLen = max(length(viewVec), 0.001);
    vec3 viewDir = viewVec / viewLen;
    float zenithFade = 1.0 - smoothstep(0.28, 0.68, viewDir.y);
    float boxEdgeY = 1.0 - smoothstep(halfBox.y * 0.72, halfBox.y, abs(rel.y));
    float boxEdgeXZ = 1.0 - smoothstep(halfBox.x * 0.80, halfBox.x, max(abs(rel.x), abs(rel.z)));

    vFade = nearFade * farFade * zenithFade * boxEdgeY * boxEdgeXZ;

    float basePx = aSize * uPixelRatio * (185.0 / dist);
    gl_PointSize = vFade > 0.004 ? clamp(basePx, 3.0, 14.0) : 0.0;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const NEEDLE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vPhase;
  varying float vFade;

  void main() {
    if (vFade <= 0.004) discard;

    vec2 p = gl_PointCoord - 0.5;
    float spin = vPhase + uTime * (1.25 + 0.75 * sin(vPhase * 2.1));
    float ca = cos(spin);
    float sa = sin(spin);
    vec2 rp = vec2(ca * p.x - sa * p.y, sa * p.x + ca * p.y);

    // Thin elongated conifer needle silhouette with gently tapered tips
    float along = abs(rp.x) / 0.45;
    if (along >= 1.0) discard;
    float taper = mix(1.0, 0.35, smoothstep(0.35, 1.0, along));
    float across = abs(rp.y) / (0.068 * taper);
    float shape = (1.0 - smoothstep(0.65, 1.0, along)) * (1.0 - smoothstep(0.35, 1.0, across));
    if (shape <= 0.008) discard;

    // Subtle sunlit ridge along the needle spine
    float ridge = 1.0 - smoothstep(0.0, 0.55, across);
    vec3 col = mix(vColor * 0.78, vColor * 1.18 + vec3(0.08, 0.06, 0.02), ridge);

    float finalAlpha = shape * vFade * uOpacity;
    if (finalAlpha <= 0.004) discard;
    gl_FragColor = vec4(col, finalAlpha);
  }
`;

const GOD_RAY_VERT = /* glsl */ `
  attribute float aPhase;
  attribute float aIntensity;
  attribute vec3 aAnchor;
  attribute vec3 aNormal;
  varying vec2 vUv;
  varying float vPhase;
  varying float vIntensity;
  varying float vDistFade;
  varying float vAngleFade;

  void main() {
    vUv = uv;
    vPhase = aPhase;
    vIntensity = aIntensity;

    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    float dist = length(worldPos.xyz - cameraPosition);
    float anchorDist = length(aAnchor - cameraPosition);

    // Near-camera fade (< 7.5m) so rider never clips through a hard beam card; far fade (> 105m)
    float nearFade = smoothstep(2.5, 7.5, min(dist, anchorDist * 0.90 + dist * 0.10));
    float farFade = 1.0 - smoothstep(105.0, 155.0, anchorDist);
    vDistFade = nearFade * farFade;

    // Gentle grazing-angle fade so crossed-quad planes blend smoothly without disappearing at oblique sun angles
    vec3 viewDir = normalize(cameraPosition - worldPos.xyz);
    vec3 worldNormal = normalize(mat3(modelMatrix) * aNormal);
    vAngleFade = smoothstep(0.12, 0.42, abs(dot(worldNormal, viewDir)));

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const GOD_RAY_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uUltraBoost;
  uniform vec3 uTopColor;
  uniform vec3 uBottomColor;
  varying vec2 vUv;
  varying float vPhase;
  varying float vIntensity;
  varying float vDistFade;
  varying float vAngleFade;

  void main() {
    if (vDistFade <= 0.002 || vAngleFade <= 0.002) discard;

    // Broad, soft lateral bell profile across beam width (0..1, center at 0.5)
    float across = abs(vUv.x - 0.5) * 2.0;
    float radialCore = exp(-across * across * mix(2.8, 3.6, uUltraBoost));
    float radialHalo = pow(max(1.0 - across, 0.0), mix(1.65, 1.9, uUltraBoost));
    float lateral = radialCore * 0.66 + radialHalo * 0.34;
    float edgeKill = 1.0 - smoothstep(0.55, 1.0, abs(across));
    lateral *= edgeKill;

    // Longitudinal fade: soft entry through canopy top (vUv.y = 1) and gentle trail fade at ground (vUv.y = 0)
    float topFade = 1.0 - smoothstep(0.76, 1.0, vUv.y);
    float bottomFade = smoothstep(0.0, 0.35, vUv.y);
    float longitudinal = topFade * bottomFade * (0.78 + 0.22 * vUv.y);

    // Subtle multi-band lateral sub-shafts and longitudinal canopy dapple modulation
    float subShaftA = 0.84 + 0.16 * sin(vUv.x * 18.0 + vPhase * 2.3 + uTime * 0.35);
    float subShaftB = 0.88 + 0.12 * cos(vUv.x * 31.0 - vPhase * 1.4 - vUv.y * 2.2);
    float lateralDapple = subShaftA * subShaftB;

    float longDapple = 0.86 + 0.14 * sin(vUv.y * 11.5 + vPhase * 1.9 - uTime * 0.55)
                     * (0.88 + 0.12 * cos(vUv.y * 23.0 - vPhase * 0.8 + vUv.x * 7.0));

    // Subtle canopy-wind shimmer bands drifting gently along the shaft
    float shimmer = 0.82 + 0.18 * sin(uTime * 0.85 + vPhase + vUv.y * 2.8)
                  * (0.86 + 0.14 * sin(uTime * 1.9 + vPhase * 1.7 + vUv.x * 5.0));

    float alpha = lateral * longitudinal * lateralDapple * longDapple * shimmer * vIntensity * vDistFade * vAngleFade * uOpacity;
    if (alpha <= 0.002) discard;

    vec3 col = mix(uBottomColor, uTopColor, clamp(vUv.y * 0.85 + radialCore * 0.25, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
  }
`;

export class TrailAtmosphereVFX {
  /**
   * @param {object} THREE - Three.js namespace object.
   * @param {object} scene - Three.js Scene to attach VFX layers to.
   * @param {object} [options] - Optional configuration overrides.
   * @param {number} [options.maxSkidQuads=360] - Ring-buffer capacity for tire skid quads.
   * @param {number} [options.skidWidth=0.14] - Skid ribbon width in meters.
   * @param {number} [options.skidElevation=0.025] - Height offset above ground in meters.
   * @param {number} [options.moteCount=180] - Number of sunlit forest pollen/dust motes & pine needles.
   * @param {number} [options.windStreakCount=40] - Number of peripheral FPV wind ribbon quads.
   * @param {number} [options.godRayCount=8] - Number of volumetric sun-shaft god-ray crossed-quads (6-10).
   * @param {object|Array<number>} [options.sunDir] - Golden-hour sun direction vector (defaults to (0.58, 0.28, 0.76)).
   * @param {string} [options.quality='high'] - Initial VFX quality preset ('low', 'medium', 'high').
   * @param {function(number, number): number} [options.getGroundHeight] - Optional terrain height lookup (x, z) => y.
   */
  constructor(THREE, scene, options = {}) {
    if (!THREE) {
      throw new Error('TrailAtmosphereVFX requires the THREE namespace as the first argument.');
    }

    this.THREE = THREE;
    this.scene = scene || null;
    this._disposed = false;
    this._time = 0;
    this._quality = typeof options.quality === 'string' ? options.quality.toLowerCase() : 'high';

    // -------------------------------------------------------------------------
    // Options
    // -------------------------------------------------------------------------
    this._maxQuads = Math.max(16, Math.floor(options.maxSkidQuads ?? 360));
    this._skidWidth = options.skidWidth ?? 0.22;
    this._skidHalfWidth = this._skidWidth * 0.5;
    this._skidElevation = options.skidElevation ?? 0.042;
    this._getGroundHeight = typeof options.getGroundHeight === 'function' ? options.getGroundHeight : null;

    this._moteCount = Math.max(1, Math.floor(options.moteCount ?? 180));
    this._moteSizeX = 26;
    this._moteSizeY = 4.5; // Tightly banded vertically (0.3m..4.8m above ground)
    this._moteSizeZ = 26;
    this._moteHalfX = this._moteSizeX * 0.5;
    this._moteHalfY = this._moteSizeY * 0.5;
    this._moteHalfZ = this._moteSizeZ * 0.5;
    this._moteMinHeightAboveGround = 0.3;
    this._moteMaxHeightAboveGround = 4.8;
    this._moteHeightSpan = this._moteMaxHeightAboveGround - this._moteMinHeightAboveGround;
    this._pixelRatio = Math.min(2, Math.max(1, Number(options.pixelRatio ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1))));

    this._windCount = Math.max(1, Math.floor(options.windStreakCount ?? 40));
    this._windInnerRadius = 2.45;
    this._windOuterRadius = 3.85;
    this._windOpacity = 0;
    this._windRoseMix = 0;

    this._godRayCount = Math.min(10, Math.max(6, Math.floor(options.godRayCount ?? 8)));
    this._sunDir = this._normalizeSunDir(options.sunDir);
    this._track = options.track || null;
    this._maxZ = this._track?.finishZ || this._track?.manifest?.finishZ || options.maxZ || GOD_RAY_DEFAULT_MAX_Z;
    this._moteOpacity = 0.24;
    this._godRayOpacity = 0.12;
    this._godRayActiveCount = this._godRayCount;

    this._needleMaxCount = Math.max(140, Math.floor(options.needleCount ?? 140));
    this._needleActiveCount = 100;
    this._needleVolumeX = 26;
    this._needleVolumeY = 10;
    this._needleVolumeZ = 26;
    this._needleOpacity = 0.88;

    // -------------------------------------------------------------------------
    // Pre-allocated scratch math objects (zero per-frame allocations)
    // -------------------------------------------------------------------------
    this._tmpContact = new THREE.Vector3();
    this._tmpSunColor = new THREE.Color();
    this._tmpFogColor = new THREE.Color();
    this._prevContact = new THREE.Vector3();
    this._prevLeft = new THREE.Vector3();
    this._prevRight = new THREE.Vector3();
    this._currLeft = new THREE.Vector3();
    this._currRight = new THREE.Vector3();
    this._prevNormal = new THREE.Vector3(0, 1, 0);
    this._currNormal = new THREE.Vector3(0, 1, 0);
    this._prevValid = false;
    this._hasPrevEdges = false;
    this._prevDirX = 0;
    this._prevDirZ = 1;
    this._ribbonQuads = 0;
    if (this._skidMesh) this._skidMesh.visible = false;
    this._quadIndex = 0;
    this._vCoord = 0;

    // Root container
    this.group = new THREE.Group();
    this.group.name = 'TrailAtmosphereVFX';

    // Build all lightweight layers (5 draw calls total at high/ultra quality)
    this._initSkidmarks();
    this._initForestMotes();
    this._initPineNeedles();
    this._initGodRays();
    this._initWindStreaks();

    this.setQuality(this._quality);

    if (this.scene && typeof this.scene.add === 'function') {
      this.scene.add(this.group);
    }
  }

  _normalizeSunDir(sunDir) {
    let sx = DEFAULT_SUN_DIR.x;
    let sy = DEFAULT_SUN_DIR.y;
    let sz = DEFAULT_SUN_DIR.z;

    if (sunDir) {
      if (Array.isArray(sunDir) && sunDir.length >= 3) {
        sx = Number(sunDir[0]);
        sy = Number(sunDir[1]);
        sz = Number(sunDir[2]);
      } else if (typeof sunDir === 'object' && 'x' in sunDir && 'y' in sunDir && 'z' in sunDir) {
        sx = Number(sunDir.x);
        sy = Number(sunDir.y);
        sz = Number(sunDir.z);
      }
    }

    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz)) {
      sx = DEFAULT_SUN_DIR.x;
      sy = DEFAULT_SUN_DIR.y;
      sz = DEFAULT_SUN_DIR.z;
    }

    const len = Math.hypot(sx, sy, sz) || 1;
    return { x: sx / len, y: sy / len, z: sz / len };
  }

  // ---------------------------------------------------------------------------
  // Layer 1: Persistent Rear-Tire Skidmarks / Carved Dirt Ruts (1 draw call)
  // ---------------------------------------------------------------------------
  _createTreadTexture() {
    const THREE = this.THREE;
    if (typeof document === 'undefined') return null;

    const S = 256;
    const canvas = document.createElement('canvas');
    canvas.width = S;
    canvas.height = S;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.clearRect(0, 0, S, S);

    // Subtle damp-earth track bed with wet-clay darkened outer rims and lower-alpha center
    // so the dual-row DH knobby lug impressions read sharply against alpine soil.
    const baseGrad = ctx.createLinearGradient(0, 0, S, 0);
    baseGrad.addColorStop(0.0, 'rgba(92, 68, 52, 0.0)');
    baseGrad.addColorStop(0.07, 'rgba(84, 60, 44, 0.22)'); // wet-clay darkened outer rim
    baseGrad.addColorStop(0.14, 'rgba(72, 50, 36, 0.42)');
    baseGrad.addColorStop(0.24, 'rgba(182, 166, 150, 0.28)');
    baseGrad.addColorStop(0.42, 'rgba(218, 206, 192, 0.34)');
    baseGrad.addColorStop(0.50, 'rgba(116, 94, 76, 0.18)'); // crisp center split channel
    baseGrad.addColorStop(0.58, 'rgba(218, 206, 192, 0.34)');
    baseGrad.addColorStop(0.76, 'rgba(182, 166, 150, 0.28)');
    baseGrad.addColorStop(0.86, 'rgba(72, 50, 36, 0.42)');
    baseGrad.addColorStop(0.93, 'rgba(84, 60, 44, 0.22)'); // wet-clay darkened outer rim
    baseGrad.addColorStop(1.0, 'rgba(92, 68, 52, 0.0)');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, S, S);

    // Sharp dual-row DH knobby tread lugs (minimal blur for crisp pressed-in edges)
    const rows = 4;
    const rowStep = S / rows;
    ctx.shadowColor = 'rgba(40, 28, 18, 0.45)';
    ctx.shadowBlur = 1.2;

    for (let r = 0; r < rows; r++) {
      const y = r * rowStep + 8;
      const alt = r % 2 === 0;

      // Dual-row center braking/traction lugs with crisp split groove
      if (alt) {
        this._drawKnob(ctx, 80, y + 4, 34, 28, 0.98, true);
        this._drawKnob(ctx, 142, y + 4, 34, 28, 0.98, true);
      } else {
        this._drawKnob(ctx, 86, y + 7, 29, 24, 0.95, true);
        this._drawKnob(ctx, 141, y + 7, 29, 24, 0.95, true);
      }

      // Transitional angled mid-knobs (sharp bite edges)
      ctx.save();
      ctx.translate(58, y + 24);
      ctx.rotate(-0.32);
      this._drawKnob(ctx, -12, -10, 24, 20, 0.90, false);
      ctx.restore();

      ctx.save();
      ctx.translate(198, y + 24);
      ctx.rotate(0.32);
      this._drawKnob(ctx, -12, -10, 24, 20, 0.90, false);
      ctx.restore();

      // Aggressive outer DH cornering lugs framing the wet-clay rim
      this._drawKnob(ctx, 24, y + (alt ? 11 : 4), 22, 32, 0.84, false);
      this._drawKnob(ctx, 210, y + (alt ? 11 : 4), 22, 32, 0.84, false);
    }

    ctx.shadowBlur = 0;

    // Soft lateral fade-out mask via destination-in so ribbon edges blend naturally into dirt
    ctx.globalCompositeOperation = 'destination-in';
    const edgeMask = ctx.createLinearGradient(0, 0, S, 0);
    edgeMask.addColorStop(0.0, 'rgba(255,255,255,0.0)');
    edgeMask.addColorStop(0.10, 'rgba(255,255,255,0.88)');
    edgeMask.addColorStop(0.5, 'rgba(255,255,255,1.0)');
    edgeMask.addColorStop(0.90, 'rgba(255,255,255,0.88)');
    edgeMask.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = edgeMask;
    ctx.fillRect(0, 0, S, S);
    ctx.globalCompositeOperation = 'source-over';

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    if ('anisotropy' in texture) texture.anisotropy = 4;
    texture.needsUpdate = true;
    return texture;
  }

  _drawKnob(ctx, x, y, w, h, alpha = 0.95, withSipe = false) {
    const r = Math.min(w, h) * 0.18;

    const traceRoundedLug = (lx, ly, lw, lh, lr) => {
      ctx.beginPath();
      ctx.moveTo(lx + lr, ly);
      ctx.lineTo(lx + lw - lr, ly);
      ctx.quadraticCurveTo(lx + lw, ly, lx + lw, ly + lr);
      ctx.lineTo(lx + lw, ly + lh - lr);
      ctx.quadraticCurveTo(lx + lw, ly + lh, lx + lw - lr, ly + lh);
      ctx.lineTo(lx + lr, ly + lh);
      ctx.quadraticCurveTo(lx, ly + lh, lx, ly + lh - lr);
      ctx.lineTo(lx, ly + lr);
      ctx.quadraticCurveTo(lx, ly, lx + lr, ly);
      ctx.closePath();
    };

    ctx.save();
    // Subtle darkened wet-clay displaced rim around the pressed lug cavity
    ctx.globalAlpha = alpha * 0.52;
    ctx.fillStyle = 'rgb(64, 44, 30)';
    traceRoundedLug(x - 3, y - 2, w + 6, h + 5, r + 1.5);
    ctx.fill();

    // Sharp, deep-pressed DH knob impression
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgb(255, 248, 238)';
    traceRoundedLug(x, y, w, h, r);
    ctx.fill();

    // Crisp recessed center micro-sipe on primary braking lugs
    if (withSipe) {
      ctx.globalAlpha = alpha * 0.65;
      ctx.fillStyle = 'rgb(88, 66, 50)';
      ctx.fillRect(x + w * 0.16, y + h * 0.44, w * 0.68, Math.max(2, h * 0.11));
    }
    ctx.restore();
  }

  _initSkidmarks() {
    const THREE = this.THREE;
    const maxVerts = this._maxQuads * 4;
    const maxIndices = this._maxQuads * 6;

    this._skidPositions = new Float32Array(maxVerts * 3);
    this._skidNormals = new Float32Array(maxVerts * 3);
    this._skidUVs = new Float32Array(maxVerts * 2);
    this._skidColors = new Float32Array(maxVerts * 4);
    this._skidIndices = new Uint16Array(maxIndices);

    // Upward-facing normals so MeshStandardMaterial reacts naturally to sun & tree shadows
    for (let i = 0; i < maxVerts; i++) {
      this._skidNormals[i * 3 + 1] = 1.0;
    }

    // Pre-populate ring-buffer triangle indices once
    for (let i = 0; i < this._maxQuads; i++) {
      const vBase = i * 4;
      const iBase = i * 6;
      this._skidIndices[iBase] = vBase;
      this._skidIndices[iBase + 1] = vBase + 1;
      this._skidIndices[iBase + 2] = vBase + 2;
      this._skidIndices[iBase + 3] = vBase + 1;
      this._skidIndices[iBase + 4] = vBase + 3;
      this._skidIndices[iBase + 5] = vBase + 2;
    }

    this._skidGeom = new THREE.BufferGeometry();
    this._skidPosAttr = new THREE.BufferAttribute(this._skidPositions, 3);
    this._skidPosAttr.setUsage(THREE.DynamicDrawUsage);
    this._skidNormAttr = new THREE.BufferAttribute(this._skidNormals, 3);
    this._skidNormAttr.setUsage(THREE.DynamicDrawUsage);
    this._skidUvAttr = new THREE.BufferAttribute(this._skidUVs, 2);
    this._skidUvAttr.setUsage(THREE.DynamicDrawUsage);
    this._skidColAttr = new THREE.BufferAttribute(this._skidColors, 4);
    this._skidColAttr.setUsage(THREE.DynamicDrawUsage);

    this._skidGeom.setAttribute('position', this._skidPosAttr);
    this._skidGeom.setAttribute('normal', this._skidNormAttr);
    this._skidGeom.setAttribute('uv', this._skidUvAttr);
    this._skidGeom.setAttribute('color', this._skidColAttr);
    this._skidGeom.setIndex(new THREE.BufferAttribute(this._skidIndices, 1));

    this._treadTexture = this._createTreadTexture();

    this._skidMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this._treadTexture || null,
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.0,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -6,
    });

    this._skidMesh = new THREE.Mesh(this._skidGeom, this._skidMat);
    this._skidMesh.name = 'TireSkidmarksRibbon';
    this._skidMesh.visible = false;
    this._skidMesh.receiveShadow = true;
    this._skidMesh.frustumCulled = false;
    this._skidMesh.renderOrder = 1;

    this.clearSkidmarks();
    this.group.add(this._skidMesh);
  }

  _computeGroundNormal(x, z, out) {
    if (this._getGroundHeight) {
      const eps = 0.25;
      const hL = this._getGroundHeight(x - eps, z);
      const hR = this._getGroundHeight(x + eps, z);
      const hD = this._getGroundHeight(x, z - eps);
      const hU = this._getGroundHeight(x, z + eps);
      if (Number.isFinite(hL) && Number.isFinite(hR) && Number.isFinite(hD) && Number.isFinite(hU)) {
        const nx = hL - hR;
        const ny = 2.0 * eps;
        const nz = hD - hU;
        const len = Math.hypot(nx, ny, nz) || 1.0;
        out.set(nx / len, ny / len, nz / len);
        return out;
      }
    }
    out.set(0, 1, 0);
    return out;
  }

  _updateSkidmarks(state, bikeRig) {
    if (!state || !bikeRig) {
      this._prevValid = false;
      return;
    }

    const bikeNode = bikeRig.group || bikeRig.bikeRoot || null;
    if (!bikeNode || typeof bikeNode.localToWorld !== 'function') {
      this._prevValid = false;
      return;
    }

    const isGrounded = Boolean(state.isGrounded);
    if (!isGrounded) {
      // Cleanly break the ribbon whenever airborne so tracks never float across jumps
      this._prevValid = false;
      this._hasPrevEdges = false;
      return;
    }

    const brakeRear = Number(state.brakeRear ?? state.rearBrake ?? 0);
    const brakeFront = Number(state.brakeFront ?? state.frontBrake ?? 0);
    const rawRearLock = state.rearLock01;
    const rearLock01 = typeof rawRearLock === 'number' && Number.isFinite(rawRearLock)
      ? Math.max(0, Math.min(1, rawRearLock))
      : 0;
    const isRearLocked = rearLock01 > 0.2;
    const isFrontOnlyBrake = brakeFront > 0.2 && rearLock01 < 0.15;
    const roll = Number(state.roll ?? state.lean ?? 0);
    const speedKmh = Number(
      state.speedKmh != null
        ? state.speedKmh
        : (state.speed != null ? state.speed * 3.6 : 0)
    );
    const surface = state.surface ?? state.surfaceType ?? 'dirt';

    const shouldLay =
      isRearLocked ||
      (!isFrontOnlyBrake && brakeRear > 0.25) ||
      Math.abs(roll) > 0.26 ||
      (speedKmh > 25 && surface === 'dirt');

    if (!shouldLay) {
      this._prevValid = false;
      this._hasPrevEdges = false;
      this._ribbonQuads = 0;
      return;
    }

    if (typeof bikeNode.updateMatrixWorld === 'function') {
      bikeNode.updateMatrixWorld(false);
    }

    // Rear tire ground contact in local APEX DH-29 bike space: (0, 0.04, -0.64)
    this._tmpContact.set(0, 0.04, -0.64);
    bikeNode.localToWorld(this._tmpContact);

    let groundY;
    if (typeof state.groundY === 'number' && Number.isFinite(state.groundY)) {
      groundY = state.groundY;
    } else if (this._getGroundHeight) {
      const h = this._getGroundHeight(this._tmpContact.x, this._tmpContact.z);
      groundY = Number.isFinite(h) ? h : (this._tmpContact.y - 0.04);
    } else {
      groundY = this._tmpContact.y - 0.04;
    }

    this._tmpContact.y = groundY + this._skidElevation;

    if (!this._prevValid) {
      this._prevContact.copy(this._tmpContact);
      this._prevLeft.copy(this._tmpContact);
      this._prevRight.copy(this._tmpContact);
      this._computeGroundNormal(this._tmpContact.x, this._tmpContact.z, this._prevNormal);
      this._hasPrevEdges = false;
      this._ribbonQuads = 0;
      this._prevValid = true;
      return;
    }

    const dx = this._tmpContact.x - this._prevContact.x;
    const dz = this._tmpContact.z - this._prevContact.z;
    const dist = Math.hypot(dx, dz);

    // Ignore micro-jitter and break ribbon on teleports/resets or large leaps
    if (dist < 0.08) return;
    if (dist > 1.8) {
      this._prevContact.copy(this._tmpContact);
      this._computeGroundNormal(this._tmpContact.x, this._tmpContact.z, this._prevNormal);
      this._hasPrevEdges = false;
      this._ribbonQuads = 0;
      return;
    }

    const tx = dx / dist;
    const tz = dz / dist;

    // Break ribbon cleanly on sharp lateral direction jumps so quads never span sideways across the trail
    if (this._hasPrevEdges) {
      const dotDir = tx * this._prevDirX + tz * this._prevDirZ;
      if (dotDir < 0.35) {
        this._prevContact.copy(this._tmpContact);
        this._computeGroundNormal(this._tmpContact.x, this._tmpContact.z, this._prevNormal);
        this._prevDirX = tx;
        this._prevDirZ = tz;
        this._hasPrevEdges = false;
        this._ribbonQuads = 0;
        return;
      }
    }

    const absRoll = Math.abs(roll);
    const isHeavySkid = isRearLocked || (!isFrontOnlyBrake && brakeRear > 0.25);
    const isHardCarve = absRoll > 0.28;
    const widthBoost = isRearLocked
      ? 1.0 + Math.min(0.58, rearLock01 * 0.58 + brakeRear * 0.10)
      : (isHeavySkid
          ? 1.0 + Math.min(0.38, brakeRear * 0.38)
          : (isHardCarve ? 1.0 + Math.min(0.32, (absRoll - 0.26) * 0.55) : 1.0));
    // Clamp half-width strictly to [0.09, 0.18]m so no abnormal horizontal rectangles appear
    const halfW = Math.min(0.18, Math.max(0.09, this._skidHalfWidth * widthBoost));
    const rx = -tz * halfW;
    const rz = tx * halfW;

    let prevLeftY = this._prevContact.y;
    let prevRightY = this._prevContact.y;
    let currLeftY = this._tmpContact.y;
    let currRightY = this._tmpContact.y;

    if (!this._hasPrevEdges) {
      const plx = this._prevContact.x - rx * 0.42;
      const plz = this._prevContact.z - rz * 0.42;
      const prx = this._prevContact.x + rx * 0.42;
      const prz = this._prevContact.z + rz * 0.42;
      if (this._getGroundHeight) {
        const hl = this._getGroundHeight(plx, plz);
        const hr = this._getGroundHeight(prx, prz);
        if (Number.isFinite(hl)) prevLeftY = hl + this._skidElevation;
        if (Number.isFinite(hr)) prevRightY = hr + this._skidElevation;
      }
      this._prevLeft.set(plx, prevLeftY, plz);
      this._prevRight.set(prx, prevRightY, prz);
      this._prevDirX = tx;
      this._prevDirZ = tz;
      this._hasPrevEdges = true;
    }

    const clx = this._tmpContact.x - rx;
    const clz = this._tmpContact.z - rz;
    const crx = this._tmpContact.x + rx;
    const crz = this._tmpContact.z + rz;
    if (this._getGroundHeight) {
      const hl = this._getGroundHeight(clx, clz);
      const hr = this._getGroundHeight(crx, crz);
      if (Number.isFinite(hl)) currLeftY = hl + this._skidElevation;
      if (Number.isFinite(hr)) currRightY = hr + this._skidElevation;
    }
    this._currLeft.set(clx, currLeftY, clz);
    this._currRight.set(crx, currRightY, crz);
    this._computeGroundNormal(this._tmpContact.x, this._tmpContact.z, this._currNormal);

    // Rich dark-loam contrast (#2b1b12) for crisp carved ruts on sunlit berms & forest dirt;
    // deeper/darker rut when rear wheel is locked (rearLock01).
    const rCol = isRearLocked ? Math.max(0.005, 0.010 - rearLock01 * 0.004) : (isHeavySkid ? 0.015 : (isHardCarve ? 0.026 : (surface === 'dirt' ? 0.082 : 0.074)));
    const gCol = isRearLocked ? Math.max(0.002, 0.005 - rearLock01 * 0.002) : (isHeavySkid ? 0.008 : (isHardCarve ? 0.014 : (surface === 'dirt' ? 0.046 : 0.046)));
    const bCol = isRearLocked ? 0.002 : (isHeavySkid ? 0.004 : (isHardCarve ? 0.008 : (surface === 'dirt' ? 0.026 : 0.032)));

    const v0 = this._quadIndex * 4;
    const pIdx = v0 * 3;
    const uIdx = v0 * 2;
    const cIdx = v0 * 4;

    const pos = this._skidPositions;
    const norm = this._skidNormals;
    const uv = this._skidUVs;
    const col = this._skidColors;

    // Prev left
    pos[pIdx] = this._prevLeft.x;
    pos[pIdx + 1] = this._prevLeft.y;
    pos[pIdx + 2] = this._prevLeft.z;

    // Prev right
    pos[pIdx + 3] = this._prevRight.x;
    pos[pIdx + 4] = this._prevRight.y;
    pos[pIdx + 5] = this._prevRight.z;

    // Curr left
    pos[pIdx + 6] = this._currLeft.x;
    pos[pIdx + 7] = this._currLeft.y;
    pos[pIdx + 8] = this._currLeft.z;

    // Curr right
    pos[pIdx + 9] = this._currRight.x;
    pos[pIdx + 10] = this._currRight.y;
    pos[pIdx + 11] = this._currRight.z;

    // Slope-aligned normals from terrain finite differences
    norm[pIdx] = this._prevNormal.x;
    norm[pIdx + 1] = this._prevNormal.y;
    norm[pIdx + 2] = this._prevNormal.z;

    norm[pIdx + 3] = this._prevNormal.x;
    norm[pIdx + 4] = this._prevNormal.y;
    norm[pIdx + 5] = this._prevNormal.z;

    norm[pIdx + 6] = this._currNormal.x;
    norm[pIdx + 7] = this._currNormal.y;
    norm[pIdx + 8] = this._currNormal.z;

    norm[pIdx + 9] = this._currNormal.x;
    norm[pIdx + 10] = this._currNormal.y;
    norm[pIdx + 11] = this._currNormal.z;

    // Scale longitudinal UV scroll so a locked rear tire smears into a continuous rut,
    // while clean front-only braking keeps normal tread definition.
    const clampedBrake = Math.min(1.0, Math.max(0.0, brakeRear));
    const smearFactor = isFrontOnlyBrake
      ? Math.min(0.2, rearLock01 * 0.85)
      : Math.min(0.95, Math.max(rearLock01 * 0.94, clampedBrake * 0.72));
    const vStart = this._vCoord;
    const vEnd = this._vCoord + dist * 1.45 * (1.0 - smearFactor);
    this._vCoord = vEnd;

    uv[uIdx] = 0;
    uv[uIdx + 1] = vStart;
    uv[uIdx + 2] = 1;
    uv[uIdx + 3] = vStart;
    uv[uIdx + 4] = 0;
    uv[uIdx + 5] = vEnd;
    uv[uIdx + 6] = 1;
    uv[uIdx + 7] = vEnd;

    // Smooth RGBA alpha taper at ribbon start so zero blunt rectangular cuts appear
    const startAlpha = Math.min(1.0, this._ribbonQuads / 3.0);
    const endAlpha = Math.min(1.0, (this._ribbonQuads + 1) / 3.0);
    const baseAlpha = isRearLocked ? Math.min(1.0, 0.94 + rearLock01 * 0.06) : (isHeavySkid ? 0.90 : (isHardCarve ? 0.84 : 0.72));
    const aPrev = startAlpha * baseAlpha;
    const aCurr = endAlpha * baseAlpha;

    // Prev left & right
    col[cIdx] = rCol; col[cIdx + 1] = gCol; col[cIdx + 2] = bCol; col[cIdx + 3] = aPrev;
    col[cIdx + 4] = rCol; col[cIdx + 5] = gCol; col[cIdx + 6] = bCol; col[cIdx + 7] = aPrev;
    // Curr left & right
    col[cIdx + 8] = rCol; col[cIdx + 9] = gCol; col[cIdx + 10] = bCol; col[cIdx + 11] = aCurr;
    col[cIdx + 12] = rCol; col[cIdx + 13] = gCol; col[cIdx + 14] = bCol; col[cIdx + 15] = aCurr;

    // Smoothly taper oldest ring-buffer quads behind the write cursor
    const tailFadeCount = 12;
    const canRange = typeof this._skidPosAttr.addUpdateRange === 'function';
    const canClear = typeof this._skidPosAttr.clearUpdateRanges === 'function';

    if (canClear) {
      this._skidPosAttr.clearUpdateRanges();
      this._skidNormAttr.clearUpdateRanges();
      this._skidUvAttr.clearUpdateRanges();
      this._skidColAttr.clearUpdateRanges();
    }
    if (canRange) {
      this._skidPosAttr.addUpdateRange(pIdx, 12);
      this._skidNormAttr.addUpdateRange(pIdx, 12);
      this._skidUvAttr.addUpdateRange(uIdx, 8);
      this._skidColAttr.addUpdateRange(cIdx, 16);
    }

    for (let t = 1; t <= tailFadeCount; t++) {
      const oldQ = (this._quadIndex + t) % this._maxQuads;
      const oc = oldQ * 16;
      const fade = (t - 1) / tailFadeCount;
      const fadeNext = t / tailFadeCount;
      if (col[oc + 3] > fade) col[oc + 3] = fade;
      if (col[oc + 7] > fade) col[oc + 7] = fade;
      if (col[oc + 11] > fadeNext) col[oc + 11] = fadeNext;
      if (col[oc + 15] > fadeNext) col[oc + 15] = fadeNext;
      if (canRange) {
        this._skidColAttr.addUpdateRange(oc, 16);
      }
    }

    this._skidPosAttr.needsUpdate = true;
    this._skidNormAttr.needsUpdate = true;
    this._skidUvAttr.needsUpdate = true;
    this._skidColAttr.needsUpdate = true;

    this._prevContact.copy(this._tmpContact);
    this._prevLeft.copy(this._currLeft);
    this._prevRight.copy(this._currRight);
    this._prevNormal.copy(this._currNormal);
    this._prevDirX = tx;
    this._prevDirZ = tz;
    this._ribbonQuads++;
    if (this._skidMesh && !this._skidMesh.visible) this._skidMesh.visible = true;
    this._quadIndex = (this._quadIndex + 1) % this._maxQuads;
  }

  // ---------------------------------------------------------------------------
  // Layer 2: Sunlit Alpine Forest Pollen / Floating Dust Motes (1 draw call)
  // ---------------------------------------------------------------------------
  _createMoteTexture() {
    const THREE = this.THREE;
    if (typeof document === 'undefined') return null;

    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
    grad.addColorStop(0.0, 'rgba(255, 232, 188, 0.92)');
    grad.addColorStop(0.24, 'rgba(255, 220, 168, 0.48)'); // #ffdca8 Golden Hour pollen glow
    grad.addColorStop(0.56, 'rgba(255, 204, 134, 0.12)');
    grad.addColorStop(1.0, 'rgba(255, 196, 118, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);

    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }

  _initForestMotes() {
    const THREE = this.THREE;
    const count = this._moteCount;

    this._motePositions = new Float32Array(count * 3);
    this._moteColors = new Float32Array(count * 3);
    this._moteSizes = new Float32Array(count);
    this._moteKinds = new Float32Array(count);
    this._moteVelX = new Float32Array(count);
    this._moteVelY = new Float32Array(count);
    this._moteVelZ = new Float32Array(count);
    this._motePhase = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const mx = (Math.random() - 0.5) * this._moteSizeX;
      const mz = (Math.random() - 0.5) * this._moteSizeZ;
      this._motePositions[i3] = mx;
      this._motePositions[i3 + 2] = mz;

      // Spawn tightly within 0.3m..4.8m above local ground when available
      const hOffset = this._moteMinHeightAboveGround + Math.random() * this._moteHeightSpan;
      if (this._getGroundHeight) {
        const gh = this._getGroundHeight(mx, mz);
        this._motePositions[i3 + 1] = Number.isFinite(gh) ? gh + hOffset : hOffset;
      } else {
        this._motePositions[i3 + 1] = hOffset;
      }

      const isNeedle = (i % 5 === 0) ? 1.0 : 0.0;
      this._moteKinds[i] = isNeedle;
      this._moteSizes[i] = isNeedle > 0.5
        ? (0.14 + Math.random() * 0.12)
        : (0.075 + Math.random() * 0.095);

      this._moteVelX[i] = (Math.random() - 0.5) * (isNeedle > 0.5 ? 0.34 : 0.22);
      this._moteVelY[i] = isNeedle > 0.5
        ? -(0.08 + Math.random() * 0.14)
        : (0.05 + Math.random() * 0.14);
      this._moteVelZ[i] = (Math.random() - 0.5) * (isNeedle > 0.5 ? 0.30 : 0.22);
      this._motePhase[i] = Math.random() * Math.PI * 2;

      // Warm Alpine Golden Hour amber pollen palette (no cool/pale white snow specks)
      const warmth = Math.random();
      if (isNeedle > 0.5) {
        this._moteColors[i3] = 0.92 + warmth * 0.08;
        this._moteColors[i3 + 1] = 0.60 + warmth * 0.12;
        this._moteColors[i3 + 2] = 0.16 + warmth * 0.12;
      } else {
        this._moteColors[i3] = 1.0;
        this._moteColors[i3 + 1] = 0.68 + warmth * 0.10;
        this._moteColors[i3 + 2] = 0.22 + warmth * 0.12;
      }
    }

    this._moteTexture = null;
    if (isNodeRendererActive()) {
      const built = buildInstancedQuadGeometry(THREE, this._moteCount, {
        aPos: { array: this._motePositions, itemSize: 3, dynamic: true },
        aCol: { array: this._moteColors, itemSize: 3 },
        aSize: { array: this._moteSizes, itemSize: 1 },
        aPhase: { array: this._motePhase, itemSize: 1 },
        aKind: { array: this._moteKinds, itemSize: 1 },
      });
      this._moteGeom = built.geometry;
      this._motePosAttr = built.attributes.aPos;
      this._moteMat = createForestMotesTSL({
        pixelRatio: this._pixelRatio,
        opacity: this._moteOpacity,
        sunDir: this._sunDir,
      });
      this._motes = new THREE.Mesh(this._moteGeom, this._moteMat);
    } else {
      this._moteGeom = new THREE.BufferGeometry();
      this._motePosAttr = new THREE.BufferAttribute(this._motePositions, 3);
      this._motePosAttr.setUsage(THREE.DynamicDrawUsage);
      this._moteGeom.setAttribute('position', this._motePosAttr);
      this._moteGeom.setAttribute('color', new THREE.BufferAttribute(this._moteColors, 3));
      this._moteGeom.setAttribute('aSize', new THREE.BufferAttribute(this._moteSizes, 1));
      this._moteGeom.setAttribute('aPhase', new THREE.BufferAttribute(this._motePhase, 1));
      this._moteGeom.setAttribute('aKind', new THREE.BufferAttribute(this._moteKinds, 1));

      this._moteMat = new THREE.ShaderMaterial({
        vertexShader: MOTE_VERT,
        fragmentShader: MOTE_FRAG,
        uniforms: {
          uTime: { value: 0 },
          uPixelRatio: { value: this._pixelRatio },
          uOpacity: { value: this._moteOpacity },
          uSunDir: { value: new THREE.Vector3(this._sunDir.x, this._sunDir.y, this._sunDir.z) },
          uUltraBoost: { value: 0 },
        },
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending,
      });

      this._motes = new THREE.Points(this._moteGeom, this._moteMat);
    }
    this._motes.name = 'SunlitForestMotes';
    this._motes.frustumCulled = false;
    this._motes.renderOrder = 5;

    this.group.add(this._motes);
  }

  _updateForestMotes(dt, camera) {
    if (!camera || !camera.position) return;

    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;

    const pos = this._motePositions;
    const vx = this._moteVelX;
    const vy = this._moteVelY;
    const vz = this._moteVelZ;
    const phase = this._motePhase;

    const sx = this._moteSizeX;
    const sz = this._moteSizeZ;
    const hx = this._moteHalfX;
    const hz = this._moteHalfZ;
    const minH = this._moteMinHeightAboveGround;
    const maxH = this._moteMaxHeightAboveGround;
    const hSpan = this._moteHeightSpan;
    const getGround = this._getGroundHeight;
    const t = this._time;

    if (this._moteMat && this._moteMat.uniforms && this._moteMat.uniforms.uTime) {
      this._moteMat.uniforms.uTime.value = t;
    }

    if (!this._moteGroundY || this._moteGroundY.length !== this._moteCount) {
      this._moteGroundY = new Float32Array(this._moteCount);
      this._moteGroundY.fill(NaN);
    }
    const moteGH = this._moteGroundY;
    this._moteGhFrame = ((this._moteGhFrame || 0) + 1) & 7;
    const ghFrame = this._moteGhFrame;

    for (let i = 0; i < this._moteCount; i++) {
      const i3 = i * 3;
      const sway = Math.sin(t * 0.9 + phase[i]);

      const x = pos[i3] + (vx[i] + sway * 0.10) * dt;
      const y = pos[i3 + 1] + (vy[i] + Math.cos(t * 0.72 + phase[i]) * 0.05) * dt;
      const z = pos[i3 + 2] + (vz[i] + sway * 0.08) * dt;

      // Seamless camera-centered horizontal wrap (zero respawning spikes, handles teleports)
      let dx = x - cx;
      const wrappedX = (dx < -hx || dx > hx);
      dx = ((dx + hx) % sx + sx) % sx - hx;
      const wx = cx + dx;
      pos[i3] = wx;

      let dz = z - cz;
      const wrappedZ = (dz < -hz || dz > hz);
      dz = ((dz + hz) % sz + sz) % sz - hz;
      const wz = cz + dz;
      pos[i3 + 2] = wz;

      // Keep mote height tightly within 0.3m..4.8m above local terrain (re-sample only on wrap or staggered 1/8 frame)
      if (getGround) {
        let gh = moteGH[i];
        if (wrappedX || wrappedZ || !Number.isFinite(gh) || ((i & 7) === ghFrame)) {
          gh = getGround(wx, wz);
          moteGH[i] = gh;
        }
        if (Number.isFinite(gh)) {
          let localY = y - gh - minH;
          localY = ((localY % hSpan) + hSpan) % hSpan;
          pos[i3 + 1] = gh + minH + localY;
        } else {
          // Camera-relative fallback strictly below the zenith fade cutoff
          const relMin = cy - 1.4;
          const relSpan = 3.5;
          let relY = y - relMin;
          relY = ((relY % relSpan) + relSpan) % relSpan;
          pos[i3 + 1] = relMin + relY;
        }
      } else {
        const relMin = cy - 1.4;
        const relSpan = 3.5;
        let relY = y - relMin;
        relY = ((relY % relSpan) + relSpan) % relSpan;
        pos[i3 + 1] = Math.min(cy + (maxH - minH) * 0.48, relMin + relY);
      }
    }

    this._motePosAttr.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // Layer 2b: GPU-Animated Falling Conifer Pine Needles (1 draw call)
  // ---------------------------------------------------------------------------
  _initPineNeedles() {
    const THREE = this.THREE;
    const count = this._needleMaxCount;

    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const fallSpeeds = new Float32Array(count);
    const drifts = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      positions[i3] = (Math.random() - 0.5) * this._needleVolumeX;
      positions[i3 + 1] = (Math.random() - 0.5) * this._needleVolumeY;
      positions[i3 + 2] = (Math.random() - 0.5) * this._needleVolumeZ;

      sizes[i] = 0.24 + Math.random() * 0.20;
      phases[i] = Math.random() * Math.PI * 2;
      fallSpeeds[i] = 0.45 + Math.random() * 0.50;
      drifts[i] = 0.35 + Math.random() * 0.55;

      // Natural mix of warm amber-brown fallen needles and muted olive-green conifer needles
      const t = Math.random();
      if (t < 0.58) {
        // Warm amber-brown / russet
        const w = Math.random();
        colors[i3] = 0.48 + w * 0.22;
        colors[i3 + 1] = 0.31 + w * 0.14;
        colors[i3 + 2] = 0.13 + w * 0.08;
      } else {
        // Muted alpine olive-green
        const g = Math.random();
        colors[i3] = 0.24 + g * 0.12;
        colors[i3 + 1] = 0.34 + g * 0.14;
        colors[i3 + 2] = 0.16 + g * 0.08;
      }
    }

    if (isNodeRendererActive()) {
      const built = buildInstancedQuadGeometry(THREE, this._needleMaxCount, {
        aPos: { array: positions, itemSize: 3 },
        aCol: { array: colors, itemSize: 3 },
        aSize: { array: sizes, itemSize: 1 },
        aPhase: { array: phases, itemSize: 1 },
        aFallSpeed: { array: fallSpeeds, itemSize: 1 },
        aDrift: { array: drifts, itemSize: 1 },
      });
      this._needleGeom = built.geometry;
      this._needleMat = createFallingNeedlesTSL({
        pixelRatio: this._pixelRatio,
        opacity: this._needleOpacity,
        volumeSize: new THREE.Vector3(this._needleVolumeX, this._needleVolumeY, this._needleVolumeZ),
      });
      this._needlePoints = new THREE.Mesh(this._needleGeom, this._needleMat);
    } else {
      this._needleGeom = new THREE.BufferGeometry();
      this._needleGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      this._needleGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      this._needleGeom.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      this._needleGeom.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
      this._needleGeom.setAttribute('aFallSpeed', new THREE.BufferAttribute(fallSpeeds, 1));
      this._needleGeom.setAttribute('aDrift', new THREE.BufferAttribute(drifts, 1));

      this._needleMat = new THREE.ShaderMaterial({
        vertexShader: NEEDLE_VERT,
        fragmentShader: NEEDLE_FRAG,
        uniforms: {
          uTime: { value: 0 },
          uPixelRatio: { value: this._pixelRatio },
          uOpacity: { value: this._needleOpacity },
          uCameraPos: { value: new THREE.Vector3(0, 0, 0) },
          uVolumeSize: { value: new THREE.Vector3(this._needleVolumeX, this._needleVolumeY, this._needleVolumeZ) },
        },
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.NormalBlending,
      });

      this._needlePoints = new THREE.Points(this._needleGeom, this._needleMat);
    }
    this._needlePoints.name = 'FallingPineNeedles';
    this._needlePoints.frustumCulled = false;
    this._needlePoints.renderOrder = 4;

    this.group.add(this._needlePoints);
  }

  _updatePineNeedles(camera) {
    if (!this._needlePoints || !this._needlePoints.visible || !this._needleMat) return;
    const uniforms = this._needleMat.uniforms;
    if (uniforms.uTime) {
      uniforms.uTime.value = this._time;
    }
    if (camera && camera.position && uniforms.uCameraPos) {
      uniforms.uCameraPos.value.copy(camera.position);
    }
  }

  // ---------------------------------------------------------------------------
  // Layer 3: Volumetric Sun-Shaft God-Rays Through Forest Canopy (1 draw call)
  // ---------------------------------------------------------------------------
  _initGodRays() {
    const THREE = this.THREE;
    const count = this._godRayCount;
    // Crossed-quad per shaft (2 orthogonal planes intersecting along sunDir) = 8 verts, 12 indices per shaft
    const vertCount = count * 8;
    const indexCount = count * 12;

    this._godRayPositions = new Float32Array(vertCount * 3);
    this._godRayUVs = new Float32Array(vertCount * 2);
    this._godRayNormals = new Float32Array(vertCount * 3);
    this._godRayAnchors = new Float32Array(vertCount * 3);
    this._godRayPhases = new Float32Array(vertCount);
    this._godRayIntensities = new Float32Array(vertCount);
    this._godRayIndices = new Uint16Array(indexCount);

    // Precompute orthogonal basis aligned to golden-hour sunDir
    const ux = this._sunDir.x;
    const uy = this._sunDir.y;
    const uz = this._sunDir.z;

    // Cross sunDir with world +Z (fallback to +X if sunDir is nearly parallel to Z)
    let refX = 0;
    let refY = 0;
    let refZ = 1;
    if (Math.abs(ux * refX + uy * refY + uz * refZ) > 0.92) {
      refX = 1;
      refY = 0;
      refZ = 0;
    }

    // R1 = normalize(U x ref)
    let r1x = uy * refZ - uz * refY;
    let r1y = uz * refX - ux * refZ;
    let r1z = ux * refY - uy * refX;
    const r1Len = Math.hypot(r1x, r1y, r1z) || 1;
    r1x /= r1Len;
    r1y /= r1Len;
    r1z /= r1Len;

    // R2 = normalize(U x R1)
    let r2x = uy * r1z - uz * r1y;
    let r2y = uz * r1x - ux * r1z;
    let r2z = ux * r1y - uy * r1x;
    const r2Len = Math.hypot(r2x, r2y, r2z) || 1;
    r2x /= r2Len;
    r2y /= r2Len;
    r2z /= r2Len;

    this._rayAxisU = { x: ux, y: uy, z: uz };
    this._rayAxisR1 = { x: r1x, y: r1y, z: r1z };
    this._rayAxisR2 = { x: r2x, y: r2y, z: r2z };

    this._godRayState = [];
    const spacing = GOD_RAY_WRAP_SPAN / count;

    for (let i = 0; i < count; i++) {
      // Deterministic organic distribution across forested trail sections
      const jitterZ = ((i * 37) % 11 - 5) * 0.9;
      const z = GOD_RAY_MIN_Z + i * spacing + jitterZ;
      const xOffset = (((i * 23) % 7) - 3) * 1.45;
      const width = 5.0 + ((i * 19) % 5) * 0.95;
      const length = 32.0 + ((i * 13) % 4) * 5.0;
      const phase = i * 1.37 + 0.4;
      const intensity = 0.80 + ((i * 29) % 5) * 0.07;

      this._godRayState.push({
        z,
        xOffset,
        width,
        length,
        phase,
        intensity,
      });

      const vBase = i * 8;
      const iBase = i * 12;

      // Quad A (indices 0..3) and Quad B (indices 4..7)
      this._godRayIndices[iBase] = vBase;
      this._godRayIndices[iBase + 1] = vBase + 1;
      this._godRayIndices[iBase + 2] = vBase + 2;
      this._godRayIndices[iBase + 3] = vBase + 1;
      this._godRayIndices[iBase + 4] = vBase + 3;
      this._godRayIndices[iBase + 5] = vBase + 2;

      this._godRayIndices[iBase + 6] = vBase + 4;
      this._godRayIndices[iBase + 7] = vBase + 5;
      this._godRayIndices[iBase + 8] = vBase + 6;
      this._godRayIndices[iBase + 9] = vBase + 5;
      this._godRayIndices[iBase + 10] = vBase + 7;
      this._godRayIndices[iBase + 11] = vBase + 6;

      for (let q = 0; q < 2; q++) {
        const uBase = (vBase + q * 4) * 2;
        // Bottom-left, bottom-right, top-left, top-right
        this._godRayUVs[uBase] = 0;
        this._godRayUVs[uBase + 1] = 0;
        this._godRayUVs[uBase + 2] = 1;
        this._godRayUVs[uBase + 3] = 0;
        this._godRayUVs[uBase + 4] = 0;
        this._godRayUVs[uBase + 5] = 1;
        this._godRayUVs[uBase + 6] = 1;
        this._godRayUVs[uBase + 7] = 1;
      }

      // Normals: Quad A normal is R2, Quad B normal is R1
      for (let k = 0; k < 4; k++) {
        const nA = (vBase + k) * 3;
        this._godRayNormals[nA] = r2x;
        this._godRayNormals[nA + 1] = r2y;
        this._godRayNormals[nA + 2] = r2z;

        const nB = (vBase + 4 + k) * 3;
        this._godRayNormals[nB] = r1x;
        this._godRayNormals[nB + 1] = r1y;
        this._godRayNormals[nB + 2] = r1z;
      }

      for (let k = 0; k < 8; k++) {
        this._godRayPhases[vBase + k] = phase;
        this._godRayIntensities[vBase + k] = intensity;
      }

      this._writeGodRayGeometry(i, 0, z, 0);
    }

    this._godRayGeom = new THREE.BufferGeometry();
    this._godRayPosAttr = new THREE.BufferAttribute(this._godRayPositions, 3);
    this._godRayPosAttr.setUsage(THREE.DynamicDrawUsage);
    this._godRayAnchorAttr = new THREE.BufferAttribute(this._godRayAnchors, 3);
    this._godRayAnchorAttr.setUsage(THREE.DynamicDrawUsage);

    this._godRayGeom.setAttribute('position', this._godRayPosAttr);
    this._godRayGeom.setAttribute('uv', new THREE.BufferAttribute(this._godRayUVs, 2));
    this._godRayGeom.setAttribute('aNormal', new THREE.BufferAttribute(this._godRayNormals, 3));
    this._godRayGeom.setAttribute('aAnchor', this._godRayAnchorAttr);
    this._godRayGeom.setAttribute('aPhase', new THREE.BufferAttribute(this._godRayPhases, 1));
    this._godRayGeom.setAttribute('aIntensity', new THREE.BufferAttribute(this._godRayIntensities, 1));
    this._godRayGeom.setIndex(new THREE.BufferAttribute(this._godRayIndices, 1));

    this._godRayMat = (isNodeRendererActive() && createGodRaysTSL({ opacity: this._godRayOpacity })) || new THREE.ShaderMaterial({
      vertexShader: GOD_RAY_VERT,
      fragmentShader: GOD_RAY_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: this._godRayOpacity },
        uUltraBoost: { value: 0 },
        uTopColor: { value: new THREE.Color(0xffe3a0) },
        uBottomColor: { value: new THREE.Color(0xff9d5c) },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    this._godRays = new THREE.Mesh(this._godRayGeom, this._godRayMat);
    this._godRays.name = 'VolumetricGodRays';
    this._godRays.frustumCulled = false;
    this._godRays.renderOrder = 6;

    this.group.add(this._godRays);
  }

  _writeGodRayGeometry(i, baseX, baseZ, fallbackY) {
    const ray = this._godRayState[i];
    const ax = baseX + ray.xOffset;
    const az = baseZ;

    let groundY = fallbackY;
    if (this._getGroundHeight) {
      const h = this._getGroundHeight(ax, az);
      if (Number.isFinite(h)) groundY = h;
    }

    // Center shaft vertically so its lower fade meets the trail and upper end reaches up into the canopy
    const u = this._rayAxisU;
    const r1 = this._rayAxisR1;
    const r2 = this._rayAxisR2;
    const halfW = ray.width * 0.5;
    const lowDist = -2.5;
    const highDist = ray.length - 2.5;

    const botX = ax + u.x * lowDist;
    const botY = groundY + u.y * lowDist;
    const botZ = az + u.z * lowDist;

    const topX = ax + u.x * highDist;
    const topY = groundY + u.y * highDist;
    const topZ = az + u.z * highDist;

    const pos = this._godRayPositions;
    const anc = this._godRayAnchors;
    const vBase = i * 8;
    const pBase = vBase * 3;

    // Quad A (spread along R1)
    pos[pBase] = botX - r1.x * halfW;
    pos[pBase + 1] = botY - r1.y * halfW;
    pos[pBase + 2] = botZ - r1.z * halfW;

    pos[pBase + 3] = botX + r1.x * halfW;
    pos[pBase + 4] = botY + r1.y * halfW;
    pos[pBase + 5] = botZ + r1.z * halfW;

    pos[pBase + 6] = topX - r1.x * halfW * 1.18;
    pos[pBase + 7] = topY - r1.y * halfW * 1.18;
    pos[pBase + 8] = topZ - r1.z * halfW * 1.18;

    pos[pBase + 9] = topX + r1.x * halfW * 1.18;
    pos[pBase + 10] = topY + r1.y * halfW * 1.18;
    pos[pBase + 11] = topZ + r1.z * halfW * 1.18;

    // Quad B (spread along R2)
    pos[pBase + 12] = botX - r2.x * halfW;
    pos[pBase + 13] = botY - r2.y * halfW;
    pos[pBase + 14] = botZ - r2.z * halfW;

    pos[pBase + 15] = botX + r2.x * halfW;
    pos[pBase + 16] = botY + r2.y * halfW;
    pos[pBase + 17] = botZ + r2.z * halfW;

    pos[pBase + 18] = topX - r2.x * halfW * 1.18;
    pos[pBase + 19] = topY - r2.y * halfW * 1.18;
    pos[pBase + 20] = topZ - r2.z * halfW * 1.18;

    pos[pBase + 21] = topX + r2.x * halfW * 1.18;
    pos[pBase + 22] = topY + r2.y * halfW * 1.18;
    pos[pBase + 23] = topZ + r2.z * halfW * 1.18;

    // Store anchor point for uniform near/far distance fading per shaft
    const anchorY = groundY + 2.2;
    for (let k = 0; k < 8; k++) {
      const ak = pBase + k * 3;
      anc[ak] = ax;
      anc[ak + 1] = anchorY;
      anc[ak + 2] = az;
    }
  }

  _updateGodRays(camera) {
    if (!this._godRays || !this._godRays.visible || this._godRayActiveCount <= 0) return;
    if (!camera || !camera.position) return;

    if (this._godRayMat && this._godRayMat.uniforms && this._godRayMat.uniforms.uTime) {
      this._godRayMat.uniforms.uTime.value = this._time;
    }

    const camX = camera.position.x;
    const camY = camera.position.y;
    const camZ = camera.position.z;
    const wrapBehind = camZ - 14;
    const span = GOD_RAY_WRAP_SPAN;
    const canRange = typeof this._godRayPosAttr.addUpdateRange === 'function';
    const canClear = typeof this._godRayPosAttr.clearUpdateRanges === 'function';
    if (canClear) {
      this._godRayPosAttr.clearUpdateRanges();
      this._godRayAnchorAttr.clearUpdateRanges();
    }
    let dirty = false;

    for (let i = 0; i < this._godRayActiveCount; i++) {
      const ray = this._godRayState[i];
      let z = ray.z;
      let wrapped = false;

      if (z < wrapBehind) {
        const steps = Math.floor((wrapBehind - z) / span) + 1;
        z += steps * span;
        wrapped = true;
      } else if (z > camZ + span) {
        const steps = Math.floor((z - (camZ + span)) / span) + 1;
        z -= steps * span;
        wrapped = true;
      }

      if (wrapped) {
        ray.z = z;
        // Hide recycled rays outside the forested trail zone [GOD_RAY_MIN_Z, this._maxZ]
        if (z < GOD_RAY_MIN_Z || z > this._maxZ) {
          const pBase = i * 24;
          for (let k = 0; k < 24; k += 3) {
            this._godRayPositions[pBase + k + 1] = -9999;
          }
        } else {
          const centerX = this._track?.getTrackCenterAtZ?.(z)?.cx ?? camX;
          this._writeGodRayGeometry(i, centerX, z, camY - 1.5);
        }

        if (canRange) {
          this._godRayPosAttr.addUpdateRange(i * 24, 24);
          this._godRayAnchorAttr.addUpdateRange(i * 24, 24);
        }
        dirty = true;
      }
    }

    if (dirty) {
      this._godRayPosAttr.needsUpdate = true;
      this._godRayAnchorAttr.needsUpdate = true;
    }
  }

  _resetGodRays() {
    if (!this._godRayState) return;
    const spacing = GOD_RAY_WRAP_SPAN / this._godRayCount;
    for (let i = 0; i < this._godRayCount; i++) {
      const jitterZ = ((i * 37) % 11 - 5) * 0.9;
      const z = GOD_RAY_MIN_Z + i * spacing + jitterZ;
      this._godRayState[i].z = z;
      const centerX = this._track?.getTrackCenterAtZ?.(z)?.cx ?? 0;
      this._writeGodRayGeometry(i, centerX, z, 0);
    }
    if (this._godRayPosAttr) this._godRayPosAttr.needsUpdate = true;
    if (this._godRayAnchorAttr) this._godRayAnchorAttr.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // Layer 4: High-Speed FPV Peripheral Wind Ribbons (1 draw call BufferGeometry + ShaderMaterial)
  // ---------------------------------------------------------------------------
  _initWindStreaks() {
    const THREE = this.THREE;
    const count = this._windCount;
    const segs = 3;
    const rows = segs + 1; // 4 rows -> 8 verts per streak
    const vertCount = count * rows * 2;
    const indexCount = count * segs * 6; // 18 indices per streak

    this._windPositions = new Float32Array(vertCount * 3);
    this._windUVs = new Float32Array(vertCount * 2);
    this._windAlphas = new Float32Array(vertCount);
    this._windIndices = new Uint16Array(indexCount);

    this._windAngle = new Float32Array(count);
    this._windRadius = new Float32Array(count);
    this._windZ = new Float32Array(count);
    this._windLength = new Float32Array(count);
    this._windHalfWidth = new Float32Array(count);
    this._windSpeedFactor = new Float32Array(count);
    this._windStrength = new Float32Array(count);
    this._windCurve = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const vBase = i * 8;
      const iBase = i * 18;
      for (let s = 0; s < segs; s++) {
        const r0 = vBase + s * 2;
        const r1 = r0 + 2;
        const idx = iBase + s * 6;
        this._windIndices[idx] = r0;
        this._windIndices[idx + 1] = r0 + 1;
        this._windIndices[idx + 2] = r1;
        this._windIndices[idx + 3] = r0 + 1;
        this._windIndices[idx + 4] = r1 + 1;
        this._windIndices[idx + 5] = r1;
      }

      const uBase = vBase * 2;
      for (let r = 0; r < rows; r++) {
        const vCoord = r / segs;
        const ur = uBase + r * 4;
        this._windUVs[ur] = 0;
        this._windUVs[ur + 1] = vCoord;
        this._windUVs[ur + 2] = 1;
        this._windUVs[ur + 3] = vCoord;
      }

      this._resetWindStreak(i, true);
    }

    this._windGeom = new THREE.BufferGeometry();
    this._windPosAttr = new THREE.BufferAttribute(this._windPositions, 3);
    this._windPosAttr.setUsage(THREE.DynamicDrawUsage);
    this._windAlphaAttr = new THREE.BufferAttribute(this._windAlphas, 1);
    this._windAlphaAttr.setUsage(THREE.DynamicDrawUsage);

    this._windGeom.setAttribute('position', this._windPosAttr);
    this._windGeom.setAttribute('uv', new THREE.BufferAttribute(this._windUVs, 2));
    this._windGeom.setAttribute('aAlpha', this._windAlphaAttr);
    this._windGeom.setIndex(new THREE.BufferAttribute(this._windIndices, 1));

    this._windMat = (isNodeRendererActive() && createWindRibbonsTSL()) || new THREE.ShaderMaterial({
      vertexShader: WIND_RIBBON_VERT,
      fragmentShader: WIND_RIBBON_FRAG,
      uniforms: {
        uColor: { value: new THREE.Color(0xf2f6ff) },
        uGoldColor: { value: new THREE.Color(0xfff4e6) },
        uRoseColor: { value: new THREE.Color(0xff7aa8) },
        uRoseMix: { value: 0 },
        uOpacity: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    this._windLines = new THREE.Mesh(this._windGeom, this._windMat);
    this._windLines.name = 'HighSpeedFPVWindStreaks';
    this._windLines.frustumCulled = false;
    this._windLines.renderOrder = 20;
    this._windLines.visible = false;

    this.group.add(this._windLines);
  }

  _resetWindStreak(i, initial) {
    // Outer screen periphery: inner radius >= 2.45, outer radius <= 3.85
    // Keeps central trail, handlebars, and upper-center mountain sky cleanly readable.
    const sector = (i / this._windCount) * Math.PI * 2;
    const minR = this._windInnerRadius;
    const maxR = this._windOuterRadius;
    const halfW = 0.024 + Math.random() * 0.026;
    const safeMinR = Math.sqrt(minR * minR + halfW * halfW) + 0.02;
    const safeMaxR = Math.sqrt(maxR * maxR - halfW * halfW) - 0.02;

    this._windAngle[i] = sector + (Math.random() - 0.5) * 0.18;
    this._windRadius[i] = safeMinR + Math.random() * Math.max(0.05, safeMaxR - safeMinR);
    this._windZ[i] = initial ? (-1.2 - Math.random() * 6.4) : (-6.8 - Math.random() * 2.2);
    this._windLength[i] = 0.85 + Math.random() * 1.15;
    this._windHalfWidth[i] = halfW;
    this._windSpeedFactor[i] = 0.88 + Math.random() * 0.62;
    this._windStrength[i] = 0.55 + Math.random() * 0.35;
    this._windCurve[i] = (Math.random() < 0.5 ? -1 : 1) * (0.045 + Math.random() * 0.055);

    const vBase = i * 8;
    const s = this._windStrength[i];
    for (let k = 0; k < 8; k++) {
      this._windAlphas[vBase + k] = s;
    }
  }

  _updateWindStreaks(dt, state, camera, cameraMode) {
    if (!camera || !camera.position || !camera.quaternion) {
      this._windLines.visible = false;
      this._windOpacity = 0;
      this._windRoseMix = 0;
      this._windMat.uniforms.uOpacity.value = 0;
      this._windMat.uniforms.uRoseMix.value = 0;
      return;
    }

    const speedKmh = state
      ? Number(
          state.speedKmh != null
            ? state.speedKmh
            : (state.speed != null ? state.speed * 3.6 : 0)
        )
      : 0;

    // Soft peripheral rushing air: activate at 26 km/h (~7.2 m/s) in FPV with
    // restrained peak opacity so streaks feel atmospheric rather than harsh scratches
    const isFpv = cameraMode === 'fpv';
    let targetOpacity = 0;
    let smoothFactor = 0;
    if (isFpv && speedKmh > 26) {
      const baseT = Math.min(1, Math.max(0, (speedKmh - 26) / 48));
      smoothFactor = Math.pow(baseT, 0.78);
      const highSurge = Math.min(1, Math.max(0, (speedKmh - 56) / 28));
      targetOpacity = smoothFactor * 0.18 + highSurge * highSurge * 0.08;
    } else if (!isFpv && speedKmh > 46) {
      const chaseT = Math.min(1, Math.max(0, (speedKmh - 46) / 36));
      smoothFactor = chaseT * chaseT * (3 - 2 * chaseT);
      targetOpacity = smoothFactor * 0.13;
    }

    // Golden-rose edge highlight ramps smoothly from 34 km/h so 38-45 km/h already pops
    const targetRoseMix = speedKmh > 34
      ? Math.min(1, Math.max(0, (speedKmh - 34) / 28))
      : 0;

    const blend = Math.min(1, dt * 10);
    this._windOpacity += (targetOpacity - this._windOpacity) * blend;
    this._windRoseMix += (targetRoseMix - this._windRoseMix) * blend;

    if (this._windOpacity <= 0.004) {
      this._windOpacity = 0;
      this._windRoseMix = 0;
      this._windMat.uniforms.uOpacity.value = 0;
      this._windMat.uniforms.uRoseMix.value = 0;
      this._windLines.visible = false;
      return;
    }

    // Align wind ribbon frame directly with camera (no mutation of camera children)
    this._windLines.position.copy(camera.position);
    this._windLines.quaternion.copy(camera.quaternion);
    this._windLines.visible = true;
    this._windMat.uniforms.uOpacity.value = this._windOpacity;
    this._windMat.uniforms.uRoseMix.value = this._windRoseMix;

    const travelSpeed = (speedKmh / 3.6) * (isFpv ? 1.24 : 0.94);
    const lenScale = 0.85 + smoothFactor * (isFpv ? 1.35 : 1.05);
    const pos = this._windPositions;
    const minR = this._windInnerRadius;
    const maxR = this._windOuterRadius;
    let alphaDirty = false;
    const canRangeAlpha = typeof this._windAlphaAttr.addUpdateRange === 'function';
    const canClearAlpha = typeof this._windAlphaAttr.clearUpdateRanges === 'function';
    if (canClearAlpha) {
      this._windAlphaAttr.clearUpdateRanges();
    }

    for (let i = 0; i < this._windCount; i++) {
      let z = this._windZ[i] + travelSpeed * this._windSpeedFactor[i] * dt;
      if (z > -0.65) {
        this._resetWindStreak(i, false);
        z = this._windZ[i];
        alphaDirty = true;
        if (canRangeAlpha) {
          this._windAlphaAttr.addUpdateRange(i * 8, 8);
        }
      } else {
        this._windZ[i] = z;
      }

      const angle = this._windAngle[i];
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const halfW = this._windHalfWidth[i];
      const curveAmp = this._windCurve[i];
      const len = this._windLength[i] * lenScale;

      // Clamp radii so every ribbon vertex remains strictly inside [minR, maxR]
      const rHead = Math.min(
        Math.sqrt(maxR * maxR - halfW * halfW),
        Math.max(Math.sqrt(minR * minR + halfW * halfW), this._windRadius[i])
      );
      const rTail = Math.min(
        rHead,
        Math.max(Math.sqrt(minR * minR + halfW * halfW), rHead * 0.96)
      );

      // Build 3-segment (4-row) gentle curved & tapered ribbon so sky corners never show straight scratches
      const i24 = i * 24;
      for (let r = 0; r < 4; r++) {
        const t = r / 3.0;
        const arch = Math.sin(t * Math.PI);
        const curAngle = angle + curveAmp * arch;
        const cA = Math.cos(curAngle);
        const sA = Math.sin(curAngle);
        const curR = rHead + (rTail - rHead) * t;
        const cx = cA * curR;
        const cy = sA * curR;
        const cz = z - len * t;
        const rowHalfW = halfW * (0.28 + 0.72 * arch);
        const px = -sA * rowHalfW;
        const py = cA * rowHalfW;
        const pOff = i24 + r * 6;
        pos[pOff] = cx - px;
        pos[pOff + 1] = cy - py;
        pos[pOff + 2] = cz;
        pos[pOff + 3] = cx + px;
        pos[pOff + 4] = cy + py;
        pos[pOff + 5] = cz;
      }
    }

    this._windPosAttr.needsUpdate = true;
    if (alphaDirty) {
      this._windAlphaAttr.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /**
   * Adjusts VFX quality scaling (e.g., god-ray shaft count, brightness, and mote shimmer).
   *
   * @param {'low'|'medium'|'high'|'ultra'} quality - Target quality preset.
   */
  setQuality(quality) {
    const q = typeof quality === 'string' ? quality.toLowerCase() : 'high';
    this._quality = q;
    const isUltra = q === 'ultra';

    if (this._motes && this._moteGeom) {
      const targetMotes = q === 'low'
        ? 0
        : (q === 'medium'
            ? Math.min(this._moteCount, 96)
            : (isUltra ? this._moteCount : Math.min(this._moteCount, 144)));
      if (this._moteGeom.isInstancedBufferGeometry) {
        this._moteGeom.instanceCount = targetMotes;
      } else {
        this._moteGeom.setDrawRange(0, targetMotes);
      }
      this._motes.visible = targetMotes > 0;
    }

    if (this._moteMat?.uniforms) {
      if (this._moteMat.uniforms.uOpacity) {
        const opScale = q === 'medium' ? 0.85 : (isUltra ? 1.22 : 1.0);
        this._moteMat.uniforms.uOpacity.value = this._moteOpacity * opScale;
      }
      if (this._moteMat.uniforms.uUltraBoost) {
        this._moteMat.uniforms.uUltraBoost.value = isUltra ? 1.0 : 0.0;
      }
    }

    if (this._needlePoints && this._needleGeom) {
      const targetNeedles = q === 'low' ? 0 : (q === 'medium' ? 60 : (isUltra ? 140 : 100));
      this._needleActiveCount = Math.min(this._needleMaxCount, targetNeedles);
      if (this._needleGeom.isInstancedBufferGeometry) { this._needleGeom.instanceCount = this._needleActiveCount; } else { this._needleGeom.setDrawRange(0, this._needleActiveCount); }
      this._needlePoints.visible = this._needleActiveCount > 0;
    }

    if (!this._godRays || !this._godRayGeom) return;

    if (this._godRayMat?.uniforms) {
      if (this._godRayMat.uniforms.uOpacity) {
        this._godRayMat.uniforms.uOpacity.value = isUltra ? this._godRayOpacity * 1.25 : this._godRayOpacity;
      }
      if (this._godRayMat.uniforms.uUltraBoost) {
        this._godRayMat.uniforms.uUltraBoost.value = isUltra ? 1.0 : 0.0;
      }
    }

    if (q === 'low') {
      this._godRayActiveCount = 0;
      this._godRays.visible = false;
      this._godRayGeom.setDrawRange(0, 0);
    } else if (q === 'medium') {
      this._godRayActiveCount = Math.max(4, Math.floor(this._godRayCount * 0.625));
      this._godRays.visible = true;
      this._godRayGeom.setDrawRange(0, this._godRayActiveCount * 12);
    } else {
      this._godRayActiveCount = this._godRayCount;
      this._godRays.visible = true;
      this._godRayGeom.setDrawRange(0, this._godRayActiveCount * 12);
    }
  }

  /**
   * Advances all VFX layers. Strictly null-safe with zero per-frame allocations.
   *
   * @param {number} dt - Frame delta time in seconds.
   * @param {object} [state] - Rider/bike state ({ isGrounded, brakeRear, roll, speedKmh, surface, groundY }).
   * @param {object} [bikeRig] - Bike rig containing `.group` or `.bikeRoot`.
   * @param {object} [camera] - Active Three.js camera.
   * @param {string} [cameraMode='fpv'] - Active camera mode ('fpv', 'chase', etc.).
   */
  update(dt, state, bikeRig, camera, cameraMode = 'fpv') {
    if (this._disposed) return;

    const safeDt = (typeof dt === 'number' && Number.isFinite(dt) && dt > 0)
      ? Math.min(dt, 0.1)
      : 0;
    this._time += safeDt;

    this._updateSkidmarks(state, bikeRig);
    this._updateForestMotes(safeDt, camera);
    this._updatePineNeedles(camera);
    this._updateGodRays(camera);
    this._updateWindStreaks(safeDt, state, camera, cameraMode);
  }

  /**
   * Clears all persistent rear-tire skidmarks and resets the ring buffer.
   */
  clearSkidmarks() {
    if (!this._skidPositions) return;

    const pos = this._skidPositions;
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] = 0;
      pos[i + 1] = -9999;
      pos[i + 2] = 0;
    }
    if (this._skidNormals) {
      const norm = this._skidNormals;
      for (let i = 0; i < norm.length; i += 3) {
        norm[i] = 0;
        norm[i + 1] = 1;
        norm[i + 2] = 0;
      }
      if (this._skidNormAttr) this._skidNormAttr.needsUpdate = true;
    }
    if (this._skidColors) this._skidColors.fill(0);
    if (this._skidUVs) this._skidUVs.fill(0);

    this._skidPosAttr.needsUpdate = true;
    this._skidUvAttr.needsUpdate = true;
    this._skidColAttr.needsUpdate = true;

    this._quadIndex = 0;
    this._vCoord = 0;
    this._ribbonQuads = 0;
    this._prevValid = false;
    this._hasPrevEdges = false;
    this._prevNormal.set(0, 1, 0);
    this._currNormal.set(0, 1, 0);
  }

  /**
   * Updates the active track reference and max Z bounds for god-rays, then resets VFX state.
   * @param {object|null} track
   */
  setTrack(track) {
    this._track = track || null;
    this._maxZ = this._track?.finishZ || this._track?.manifest?.finishZ || GOD_RAY_DEFAULT_MAX_Z;
    this.reset();
  }

  /**
   * Updates the sun direction for both sunlit forest motes and volumetric god-rays.
   * @param {{x:number,y:number,z:number}} dir
   */
  setSunDirection(dir) {
    this._sunDir = this._normalizeSunDir(dir);
    if (this._moteMat && this._moteMat.uniforms && this._moteMat.uniforms.uSunDir) {
      this._moteMat.uniforms.uSunDir.value.set(this._sunDir.x, this._sunDir.y, this._sunDir.z);
    }
    const ux = this._sunDir.x;
    const uy = this._sunDir.y;
    const uz = this._sunDir.z;
    let refX = 0;
    let refY = 0;
    let refZ = 1;
    if (Math.abs(ux * refX + uy * refY + uz * refZ) > 0.92) {
      refX = 1;
      refY = 0;
      refZ = 0;
    }
    let r1x = uy * refZ - uz * refY;
    let r1y = uz * refX - ux * refZ;
    let r1z = ux * refY - uy * refX;
    const r1Len = Math.hypot(r1x, r1y, r1z) || 1;
    r1x /= r1Len;
    r1y /= r1Len;
    r1z /= r1Len;
    let r2x = uy * r1z - uz * r1y;
    let r2y = uz * r1x - ux * r1z;
    let r2z = ux * r1y - uy * r1x;
    const r2Len = Math.hypot(r2x, r2y, r2z) || 1;
    r2x /= r2Len;
    r2y /= r2Len;
    r2z /= r2Len;
    this._rayAxisU = { x: ux, y: uy, z: uz };
    this._rayAxisR1 = { x: r1x, y: r1y, z: r1z };
    this._rayAxisR2 = { x: r2x, y: r2y, z: r2z };
    this._resetGodRays();
  }

  /**
   * Synchronizes god-rays, motes, and wind highlights with the active atmosphere preset.
   * @param {number|string|THREE.Color} sunColor
   * @param {number|string|THREE.Color} fogColor
   * @param {{x:number,y:number,z:number}|Array<number>} [sunDir]
   */
  setAtmosphere(sunColor, fogColor, sunDir) {
    if (this._disposed) return;
    if (sunDir) {
      this.setSunDirection(sunDir);
    }
    if (this._godRayMat && this._godRayMat.uniforms) {
      const sc = sunColor != null ? this._tmpSunColor.set(sunColor) : null;
      const fc = fogColor != null ? this._tmpFogColor.set(fogColor) : null;
      if (sc && this._godRayMat.uniforms.uTopColor) {
        this._godRayMat.uniforms.uTopColor.value.copy(sc);
      }
      if (this._godRayMat.uniforms.uBottomColor) {
        if (sc && fc) {
          this._godRayMat.uniforms.uBottomColor.value.copy(sc).lerp(fc, 0.45);
        } else if (fc) {
          this._godRayMat.uniforms.uBottomColor.value.copy(fc);
        } else if (sc) {
          this._godRayMat.uniforms.uBottomColor.value.copy(sc);
        }
      }
    }
    if (this._windMat && this._windMat.uniforms && sunColor != null && this._windMat.uniforms.uGoldColor) {
      this._windMat.uniforms.uGoldColor.value.set(sunColor);
    }
  }

  /**
   * Resets transient VFX state (skidmarks, god-rays, and wind streak fade) for run restarts.
   */
  reset() {
    this.clearSkidmarks();
    this._resetGodRays();
    this._windOpacity = 0;
    this._windRoseMix = 0;
    if (this._windMat && this._windMat.uniforms) {
      if (this._windMat.uniforms.uOpacity) this._windMat.uniforms.uOpacity.value = 0;
      if (this._windMat.uniforms.uRoseMix) this._windMat.uniforms.uRoseMix.value = 0;
    }
    if (this._windLines) this._windLines.visible = false;
  }

  /**
   * Releases all GPU geometries, materials, textures, and detaches from scene.
   */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    if (this.scene && typeof this.scene.remove === 'function') {
      this.scene.remove(this.group);
    }

    if (this._skidGeom) this._skidGeom.dispose();
    if (this._skidMat) this._skidMat.dispose();
    if (this._treadTexture) this._treadTexture.dispose();

    if (this._moteGeom) this._moteGeom.dispose();
    if (this._moteMat) this._moteMat.dispose();
    if (this._moteTexture) this._moteTexture.dispose();

    if (this._needleGeom) this._needleGeom.dispose();
    if (this._needleMat) this._needleMat.dispose();

    if (this._godRayGeom) this._godRayGeom.dispose();
    if (this._godRayMat) this._godRayMat.dispose();

    if (this._windGeom) this._windGeom.dispose();
    if (this._windMat) this._windMat.dispose();

    this._skidMesh = null;
    this._motes = null;
    this._needlePoints = null;
    this._godRays = null;
    this._windLines = null;
  }
}
