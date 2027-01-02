// ═══════════════════════════════════════════════════════════════════════════════
// APEX DH-29 // TSLPostProcessPipeline (v57) — Native WebGPU + WebGL2 Node Post-FX
//   + True 3D World-Space CSM Volumetric Raymarching (half-res RTT + bilateral upsample)
//   + Screen-Space Contact Shadows (SSCS) + 1-Bounce Half-Res SSGI
//   + 2-Pass Ping-Pong Linear HDR TAA (YCoCg Variance Clip + Halton(2,3) Jitter) + 5-Tap RCAS
//   + Asymmetric Auto-Exposure + AgX Filmic Rolloff + Cinematic Vogel-Disk DoF
import * as THREE from 'three';

// 8-sample Halton(2, 3) low-discrepancy sub-pixel jitter sequence in [-0.5, +0.5]
const HALTON_8 = Object.freeze([
  [0.5 - 0.5, 0.33333333 - 0.5],
  [0.25 - 0.5, 0.66666667 - 0.5],
  [0.75 - 0.5, 0.11111111 - 0.5],
  [0.125 - 0.5, 0.44444444 - 0.5],
  [0.625 - 0.5, 0.77777778 - 0.5],
  [0.375 - 0.5, 0.22222222 - 0.5],
  [0.875 - 0.5, 0.55555556 - 0.5],
  [0.0625 - 0.5, 0.88888889 - 0.5],
]);
// Drop-in API-compatible twin of PostProcessPipeline.js for WebGPURenderer.
// Features:
//   - GTAONode (Ground Truth Ambient Occlusion) via MRT (output + normalView)
//     with halo-free alpine distance fade (32m..56m) + sky depth mask
//   - Automatic dual-stage fallback (build-time + render-time) to non-MRT if a GPU
//     driver rejects MRT normal passes, keeping Bloom + CA + split-tone active
//   - Quality presets: low (direct), medium (bloom+grade), high (GTAO light),
//     ultra (GTAO crisp + richer golden-hour bloom & split-tone)
//   - Dynamic speed/landing chromatic aberration (explicit vec2(0.5, 0.5) center)
// ═══════════════════════════════════════════════════════════════════════════════

const QUALITY_CONFIGS = {
  low: {
    active: false,
    gtao: false,
    aoStrength: 0.0,
    aoScale: 0.5,
    aoSamples: 8,
    aoRadius: 0.28,
    aoThickness: 0.75,
    aoGain: 1.0,
    bloomStrength: 0.0,
    bloomRadius: 0.48,
    bloomThreshold: 0.92,
    caBase: 0.0,
    caSpeedScale: 0.0,
    splitTone: 0.0,
    godRayTaps: 0,
    godRayStrength: 0.0,
    godRayFallbackStrength: 0.0,
    volSteps: 0,
    volStrength: 0.0,
    volMaxDist: 65.0,
    volUseCascade2: false,
    volScale: 0.0,
    bilateralUpsample: false,
    aerialPerspective: false,
    mieDensity: 0.0,
    rayleighDensity: 0.0,
    mistNoiseStrength: 0.0,
    valleyFogStrength: 0.0,
    flareStrength: 0.0,
    contactShadowSteps: 0,
    contactShadowStrength: 0.0,
    ssgiTaps: 0,
    ssgiStrength: 0.0,
    ssgiRadius: 0.0,
    ssgiMaxDist: 0.0,
    ssgiScale: 0.0,
    agxStrength: 0.0,
    dofTaps: 0,
    dofMaxRadiusPx: 0.0,
    taa: false,
    rcasSharpness: 0.0,
  },
  medium: {
    active: true,
    gtao: false,
    aoStrength: 0.0,
    aoScale: 0.5,
    aoSamples: 8,
    aoRadius: 0.28,
    aoThickness: 0.75,
    aoGain: 1.0,
    bloomStrength: 0.14,
    bloomRadius: 0.48,
    bloomThreshold: 0.92,
    caBase: 0.0,
    caSpeedScale: 0.0,
    splitTone: 0.20,
    godRayTaps: 10,
    godRayStrength: 0.34,
    godRayFallbackStrength: 0.34,
    volSteps: 0,
    volStrength: 0.0,
    volMaxDist: 65.0,
    volUseCascade2: false,
    volScale: 0.0,
    bilateralUpsample: false,
    aerialPerspective: false,
    mieDensity: 0.0028,
    rayleighDensity: 0.0009,
    mistNoiseStrength: 0.25,
    valleyFogStrength: 0.18,
    flareStrength: 0.45,
    contactShadowSteps: 0,
    contactShadowStrength: 0.0,
    ssgiTaps: 0,
    ssgiStrength: 0.0,
    ssgiRadius: 0.0,
    ssgiMaxDist: 0.0,
    ssgiScale: 0.0,
    agxStrength: 0.65,
    dofTaps: 0,
    dofMaxRadiusPx: 0.0,
    taa: false,
    rcasSharpness: 0.0,
  },
  high: {
    active: true,
    gtao: true,
    aoStrength: 0.56,
    aoScale: 0.5,
    aoSamples: 10,
    aoRadius: 0.30,
    aoThickness: 0.80,
    aoGain: 1.05,
    bloomStrength: 0.22,
    bloomRadius: 0.56,
    bloomThreshold: 0.88,
    caBase: 0.0,
    caSpeedScale: 0.0036,
    splitTone: 0.26,
    godRayTaps: 10,
    godRayStrength: 0.24,
    godRayFallbackStrength: 0.48,
    volSteps: 14,
    volStrength: 0.44,
    volMaxDist: 65.0,
    volUseCascade2: false,
    volScale: 0.5,
    bilateralUpsample: true,
    aerialPerspective: true,
    mieDensity: 0.0034,
    rayleighDensity: 0.0012,
    mistNoiseStrength: 0.42,
    valleyFogStrength: 0.26,
    flareStrength: 0.80,
    contactShadowSteps: 6,
    contactShadowStrength: 0.58,
    ssgiTaps: 6,
    ssgiStrength: 0.34,
    ssgiRadius: 0.055,
    ssgiMaxDist: 38.0,
    ssgiScale: 0.5,
    agxStrength: 0.72,
    dofTaps: 8,
    dofMaxRadiusPx: 8.0,
    taa: true,
    rcasSharpness: 0.28,
  },
  ultra: {
    active: true,
    gtao: true,
    aoStrength: 0.72,
    aoScale: 0.75,
    aoSamples: 16,
    aoRadius: 0.36,
    aoThickness: 0.92,
    aoGain: 1.15,
    bloomStrength: 0.30,
    bloomRadius: 0.64,
    bloomThreshold: 0.85,
    caBase: 0.0,
    caSpeedScale: 0.0050,
    splitTone: 0.34,
    godRayTaps: 12,
    godRayStrength: 0.28,
    godRayFallbackStrength: 0.60,
    volSteps: 22,
    volStrength: 0.54,
    volMaxDist: 140.0,
    volUseCascade2: true,
    volScale: 0.5,
    bilateralUpsample: true,
    aerialPerspective: true,
    mieDensity: 0.0040,
    rayleighDensity: 0.0015,
    mistNoiseStrength: 0.52,
    valleyFogStrength: 0.32,
    flareStrength: 1.0,
    contactShadowSteps: 8,
    contactShadowStrength: 0.72,
    ssgiTaps: 8,
    ssgiStrength: 0.44,
    ssgiRadius: 0.068,
    ssgiMaxDist: 46.0,
    ssgiScale: 0.5,
    agxStrength: 0.78,
    dofTaps: 12,
    dofMaxRadiusPx: 11.0,
    taa: true,
    rcasSharpness: 0.34,
  },
};

export class TSLPostProcessPipeline {
  constructor(rendererCtx, options = {}) {
    this.rendererCtx = rendererCtx;
    this.renderer = rendererCtx.renderer;
    this.webgpuMod = rendererCtx.webgpuMod;
    this.tslMod = rendererCtx.tslMod;

    this.enabled = options.enabled !== undefined ? Boolean(options.enabled) : true;
    this.quality = options.quality || 'high';
    this.ssaoEnabled = options.gtaoAllowed !== undefined ? Boolean(options.gtaoAllowed) : true;
    this._gtaoAllowed = options.gtaoAllowed !== undefined ? Boolean(options.gtaoAllowed) : true;
    this.ssaoStrength = 0.58;
    this.hazeStrength = options.hazeStrength ?? 0.22;
    this.ultraMode = this.quality === 'ultra';

    this._pipeline = null;
    this._scenePass = null;
    this._aoPass = null;
    this._boundScene = null;
    this._boundCamera = null;
    this._bloomMod = null;
    this._caMod = null;
    this._gtaoMod = null;
    this._addonsLoaded = false;
    this._ready = false;
    this._initFailed = false;
    this._mrtFailed = false;
    this._gtaoActive = false;
    this._needsRebuild = false;
    this._landingPulse = 0;

    // Persistent split-tone RGB tint arrays (synced from atmosphere preset)
    this._shadowTintVal = [0.95, 0.98, 1.06];
    this._highlightTintVal = [1.05, 1.01, 0.94];

    // Uniform nodes
    this._uVignette = null;
    this._uCaStrength = null;
    this._uExposureBoost = null;
    this._uSplitTone = null;
    this._uShadowTint = null;
    this._uHighlightTint = null;
    this._uLandingPulse = null;
    this._uUltraMode = null;
    this._uAoStrength = null;
    this._bloomNode = null;
    this._sunScreenPosVal = [0.5, 0.35];
    this._sunVisibilityVal = 0.0;
    this._sunColorVal = [1.0, 0.80, 0.52];
    this._uSunScreenPos = null;
    this._uSunVisibility = null;
    this._uSunColor = null;
    this._uGodRayStrength = null;
    this._uValleyFogStrength = null;
    this._uHazeStrength = null;
    this._uFlareStrength = null;

    // v55 True 3D CSM Volumetric & Aerial Perspective state (zero per-frame allocations)
    this._sunLight = null;
    this._csmShadow = null;
    this._volActive = false;
    this._volFailed = false;
    this._rttFailed = false;
    this._volLoggedOnce = false;
    this._volRtt = null;
    this._volBoundTex0 = null;
    this._volBoundTex1 = null;
    this._volBoundTex2 = null;
    this._invProjMat = new THREE.Matrix4();
    this._camWorldMat = new THREE.Matrix4();
    this._camPosVec = new THREE.Vector3();
    this._sunDirWorldVec = new THREE.Vector3(0.45, 0.35, -0.82).normalize();
    this._cascadeMat0 = new THREE.Matrix4();
    this._cascadeMat1 = new THREE.Matrix4();
    this._cascadeMat2 = new THREE.Matrix4();
    this._timeVal = 0.0;
    this._refElevationVal = 465.0;
    this._uInvProj = null;
    this._uCamWorld = null;
    this._uCamPos = null;
    this._uSunDirWorld = null;
    this._uTime = null;
    this._uRefElevation = null;
    this._uVolStrength = null;
    this._uVolMaxDist = null;
    this._uCascadeSplit0 = null;
    this._uCascadeSplit1 = null;
    this._uCascadeMat0 = null;
    this._uCascadeMat1 = null;
    this._uCascadeMat2 = null;

    // v56 SSCS + 1-Bounce SSGI + Cinematic Camera Suite state (zero per-frame allocations)
    this._projMat = new THREE.Matrix4();
    this._sunDirViewVec = new THREE.Vector3(0.45, 0.35, -0.82).normalize();
    this._camFwdTmp = new THREE.Vector3();
    this._uProjMat = null;
    this._uSunDirView = null;
    this._uContactShadowStrength = null;
    this._ssgiRtt = null;
    this._ssgiActive = false;
    this._ssgiLoggedOnce = false;
    this._uSsgiStrength = null;
    this._uSsgiRadius = null;
    this._uSsgiMaxDist = null;
    this._adaptedExposure = 1.0;
    this._canopyShadeVal = 0.0;
    this._uAgxStrength = null;
    this._dofStrengthVal = 0.0;
    this._dofFocusDistVal = 6.0;
    this._dofFocusRangeVal = 4.0;
    this._uDofStrength = null;
    this._uDofFocusDist = null;
    this._uDofFocusRange = null;

    // v57 2-Pass Ping-Pong Linear HDR TAA + 5-Tap RCAS state (zero per-frame allocations)
    this._taaActive = false;
    this._taaFailed = false;
    this._taaLoggedOnce = false;
    this._taaResolvePipeline = null;
    this._taaCurrRtt = null;
    this._taaRtA = null;
    this._taaRtB = null;
    this._taaPing = 0;
    this._taaFrameIndex = 0;
    this._taaHistoryValid = false;
    this._taaRenderW = 0;
    this._taaRenderH = 0;
    this._prevViewProjMat = new THREE.Matrix4();
    this._currViewProjMat = new THREE.Matrix4();
    this._prevCamPosVec = new THREE.Vector3();
    this._uPrevViewProj = null;
    this._uTaaReset = null;
    this._uTaaHistoryTex = null;
    this._uTaaOutputTex = null;
    this._uRcasSharpness = null;

    this._addonsPromise = this._preloadAddons();
  }

  async _preloadAddons() {
    try {
      const [bloomMod, caMod, gtaoMod] = await Promise.all([
        import('three/addons/tsl/display/BloomNode.js').catch(() => null),
        import('three/addons/tsl/display/ChromaticAberrationNode.js').catch(() => null),
        import('three/addons/tsl/display/GTAONode.js').catch(() => null),
      ]);
      this._bloomMod = bloomMod;
      this._caMod = caMod;
      this._gtaoMod = gtaoMod;
    } catch (_) {}
    this._addonsLoaded = true;
  }

  _disposePipelineOnly() {
    try {
      this._pipeline?.dispose?.();
    } catch (_) {}
    try {
      this._taaResolvePipeline?.dispose?.();
    } catch (_) {}
    try {
      this._taaRtA?.dispose?.();
    } catch (_) {}
    try {
      this._taaRtB?.dispose?.();
    } catch (_) {}
    this._pipeline = null;
    this._taaResolvePipeline = null;
    this._taaCurrRtt = null;
    this._taaRtA = null;
    this._taaRtB = null;
    this._taaActive = false;
    this._taaHistoryValid = false;
    this._taaPing = 0;
    this._uPrevViewProj = null;
    this._uTaaReset = null;
    this._uTaaHistoryTex = null;
    this._uTaaOutputTex = null;
    this._uRcasSharpness = null;
    this._scenePass = null;
    this._aoPass = null;
    this._bloomNode = null;
    this._volRtt = null;
    this._volActive = false;
    this._ssgiRtt = null;
    this._ssgiActive = false;
    this._volBoundTex0 = null;
    this._volBoundTex1 = null;
    this._volBoundTex2 = null;
    this._gtaoActive = false;
    this._ready = false;
  }

  setVolumetricRefs(sunLight, csmShadow) {
    this._sunLight = sunLight || null;
    this._csmShadow = csmShadow || null;
  }

  _buildPipeline(scene, camera) {
    this._disposePipelineOnly();
    const qCfg = QUALITY_CONFIGS[this.quality] || QUALITY_CONFIGS.high;

    try {
      const { webgpuMod, tslMod } = this;
      const PipelineCtor = webgpuMod.RenderPipeline || webgpuMod.PostProcessing;
      if (!PipelineCtor || !tslMod?.pass) {
        throw new Error('PostProcessing/RenderPipeline or pass() not found');
      }

      const {
        pass, uniform, screenUV, screenCoordinate, screenSize, vec2, vec3, vec4, float, int,
        length, normalize, smoothstep, mix, clamp, dot, cross, max, min, abs, pow, exp, sqrt, step, fract, sin, cos,
        dFdx, dFdy, texture, rtt, Loop, mrt, output, normalView, perspectiveDepthToViewZ
      } = tslMod;

      const uVignette = uniform(0.18);
      const uCaStrength = uniform(qCfg.caBase);
      const uExposureBoost = uniform(1.0);
      const uSplitTone = uniform(qCfg.splitTone);
      const uShadowTint = uniform(vec3(this._shadowTintVal[0], this._shadowTintVal[1], this._shadowTintVal[2]));
      const uHighlightTint = uniform(vec3(this._highlightTintVal[0], this._highlightTintVal[1], this._highlightTintVal[2]));
      const uLandingPulse = uniform(0.0);
      const uUltraMode = uniform(this.ultraMode ? 1.0 : 0.0);
      const uAoStrength = uniform(this.ssaoEnabled && qCfg.gtao ? qCfg.aoStrength : 0.0);

      this._uVignette = uVignette;
      this._uCaStrength = uCaStrength;
      this._uExposureBoost = uExposureBoost;
      this._uSplitTone = uSplitTone;
      this._uShadowTint = uShadowTint;
      this._uHighlightTint = uHighlightTint;
      this._uLandingPulse = uLandingPulse;
      this._uUltraMode = uUltraMode;
      this._uAoStrength = uAoStrength;

      const uSunScreenPos = uniform(vec2(this._sunScreenPosVal[0], this._sunScreenPosVal[1]));
      const uSunVisibility = uniform(this._sunVisibilityVal);
      const uSunColor = uniform(vec3(this._sunColorVal[0], this._sunColorVal[1], this._sunColorVal[2]));
      const uGodRayStrength = uniform(qCfg.godRayStrength || 0.0);
      const uValleyFogStrength = uniform(qCfg.valleyFogStrength || 0.0);
      const uHazeStrength = uniform(this.hazeStrength);
      const uFlareStrength = uniform(qCfg.flareStrength || 0.0);

      this._uSunScreenPos = uSunScreenPos;
      this._uSunVisibility = uSunVisibility;
      this._uSunColor = uSunColor;
      this._uGodRayStrength = uGodRayStrength;
      this._uValleyFogStrength = uValleyFogStrength;
      this._uHazeStrength = uHazeStrength;
      this._uFlareStrength = uFlareStrength;

      // v55 3D world-space camera, sun, elevation & CSM cascade uniforms
      const uInvProj = uniform(this._invProjMat);
      const uCamWorld = uniform(this._camWorldMat);
      const uCamPos = uniform(this._camPosVec);
      const uSunDirWorld = uniform(this._sunDirWorldVec);
      const uTime = uniform(this._timeVal);
      const uRefElevation = uniform(this._refElevationVal);
      const uVolStrength = uniform(qCfg.volStrength || 0.0);
      const uVolMaxDist = uniform(qCfg.volMaxDist || 65.0);
      const uCascadeSplit0 = uniform(18.0);
      const uCascadeSplit1 = uniform(65.0);
      const uCascadeMat0 = uniform(this._cascadeMat0);
      const uCascadeMat1 = uniform(this._cascadeMat1);
      const uCascadeMat2 = uniform(this._cascadeMat2);

      this._uInvProj = uInvProj;
      this._uCamWorld = uCamWorld;
      this._uCamPos = uCamPos;
      this._uSunDirWorld = uSunDirWorld;
      this._uTime = uTime;
      this._uRefElevation = uRefElevation;
      this._uVolStrength = uVolStrength;
      this._uVolMaxDist = uVolMaxDist;
      this._uCascadeSplit0 = uCascadeSplit0;
      this._uCascadeSplit1 = uCascadeSplit1;
      this._uCascadeMat0 = uCascadeMat0;
      this._uCascadeMat1 = uCascadeMat1;
      this._uCascadeMat2 = uCascadeMat2;

      // v56 SSCS, 1-Bounce SSGI, AgX & Vogel-Disk DoF uniforms
      const uProjMat = uniform(this._projMat);
      const uSunDirView = uniform(this._sunDirViewVec);
      const uContactShadowStrength = uniform(qCfg.contactShadowStrength || 0.0);
      const uSsgiStrength = uniform(qCfg.ssgiStrength || 0.0);
      const uSsgiRadius = uniform(qCfg.ssgiRadius || 0.055);
      const uSsgiMaxDist = uniform(qCfg.ssgiMaxDist || 38.0);
      const uAgxStrength = uniform(qCfg.agxStrength || 0.0);
      const uDofStrength = uniform(this._dofStrengthVal || 0.0);
      const uDofFocusDist = uniform(this._dofFocusDistVal || 6.0);
      const uDofFocusRange = uniform(this._dofFocusRangeVal || 4.0);

      this._uProjMat = uProjMat;
      this._uSunDirView = uSunDirView;
      this._uContactShadowStrength = uContactShadowStrength;
      this._uSsgiStrength = uSsgiStrength;
      this._uSsgiRadius = uSsgiRadius;
      this._uSsgiMaxDist = uSsgiMaxDist;
      this._uAgxStrength = uAgxStrength;
      this._uDofStrength = uDofStrength;
      this._uDofFocusDist = uDofFocusDist;
      this._uDofFocusRange = uDofFocusRange;

      const scenePass = pass(scene, camera);
      this._scenePass = scenePass;

      // Optional MRT + GTAO (Ground Truth Ambient Occlusion) on High / Ultra
      const wantGtao = Boolean(
        !this._mrtFailed &&
        qCfg.gtao &&
        this._gtaoAllowed && this.ssaoEnabled &&
        this._gtaoMod?.ao &&
        typeof mrt === 'function' &&
        output &&
        normalView &&
        typeof perspectiveDepthToViewZ === 'function'
      );

      let colorNode = scenePass.getTextureNode('output');
      let scenePassNormalTex = null;

      if (wantGtao) {
        try {
          scenePass.setMRT(mrt({ output, normal: normalView }));
          const scenePassDepth = scenePass.getTextureNode('depth');
          const scenePassNormal = scenePass.getTextureNode('normal');
          scenePassNormalTex = scenePassNormal;
          const aoPass = this._gtaoMod.ao(scenePassDepth, scenePassNormal, camera);
          aoPass.resolutionScale = qCfg.aoScale;
          if (aoPass.samples) aoPass.samples.value = qCfg.aoSamples;
          if (aoPass.radius) aoPass.radius.value = qCfg.aoRadius;
          if (aoPass.thickness) aoPass.thickness.value = qCfg.aoThickness;
          if (aoPass.distanceExponent) aoPass.distanceExponent.value = 1.35;
          if (aoPass.distanceFallOff) aoPass.distanceFallOff.value = 0.85;
          if (aoPass.scale) aoPass.scale.value = qCfg.aoGain;

          // Halo-free alpine outdoor blend: fade AO by view distance (32m..56m) and mask sky
          const viewZ = perspectiveDepthToViewZ(
            scenePassDepth.r,
            float(camera.near),
            float(camera.far)
          );
          const distFade = float(1.0).sub(smoothstep(32.0, 56.0, viewZ.negate()));
          const skyMask = float(1.0).sub(smoothstep(0.9995, 0.99995, scenePassDepth.r));
          const aoWeight = clamp(uAoStrength.mul(distFade).mul(skyMask), 0.0, 0.85);
          const aoSample = clamp(aoPass.getTextureNode().r, 0.35, 1.0);
          const aoMult = mix(float(1.0), aoSample, aoWeight);

          colorNode = vec4(colorNode.rgb.mul(aoMult), colorNode.a);
          this._aoPass = aoPass;
          this._gtaoActive = true;
        } catch (mrtErr) {
          console.warn('[TSLPostProcessPipeline] MRT/GTAO unavailable, falling back to non-MRT:', mrtErr?.message || mrtErr);
          this._mrtFailed = true;
          this._gtaoActive = false;
          scenePassNormalTex = null;
          // Rebuild clean non-MRT scenePass
          const cleanPass = pass(scene, camera);
          this._scenePass = cleanPass;
          colorNode = cleanPass.getTextureNode('output');
        }
      }

      // v54 Depth-Based Valley Mist / Aerial Height Fog + Depth-Occluded Volumetric God Rays
      const scenePassTex = this._scenePass.getTextureNode('output');
      let scenePassDepthTex = null;
      try {
        scenePassDepthTex = this._scenePass?.getTextureNode?.('depth') || null;
      } catch (_) {
        scenePassDepthTex = null;
      }

      const toSun = uSunScreenPos.sub(screenUV);
      const rayDist = length(toSun);
      const sunFaceFade = smoothstep(0.0, 0.92, clamp(uSunVisibility, 0.0, 1.0));

      // Helper: unproject screenUV -> world ray direction & Euclidean distance from scenePassDepth
      const isNodeYFlip = Boolean(this.rendererCtx?.isNodeRenderer);
      const reconstructWorldRay = (uvNode, depthNode) => {
        const ndcX = uvNode.x.mul(2.0).sub(1.0);
        const ndcY = (isNodeYFlip ? float(1.0).sub(uvNode.y) : uvNode.y).mul(2.0).sub(1.0);
        const viewFarH = uInvProj.mul(vec4(ndcX, ndcY, float(1.0), float(1.0)));
        const viewFar = viewFarH.xyz.div(max(abs(viewFarH.w), float(0.0001)));
        const worldDir = normalize(uCamWorld.mul(vec4(viewFar, float(0.0))).xyz);
        const viewDirNorm = normalize(viewFar);
        const cosViewZ = max(abs(viewDirNorm.z), float(0.001));
        const viewZ = perspectiveDepthToViewZ(depthNode, float(camera.near), float(camera.far));
        const worldDist = max(viewZ.negate(), float(0.0)).div(cosViewZ);
        return { worldDir, worldDist, viewZ };
      };

      // Helper: unproject screenUV + depth -> view-space position & linear positive depth
      const reconstructViewPos = (uvNode, depthNode) => {
        const ndcX = uvNode.x.mul(2.0).sub(1.0);
        const ndcY = (isNodeYFlip ? float(1.0).sub(uvNode.y) : uvNode.y).mul(2.0).sub(1.0);
        const vFarH = uInvProj.mul(vec4(ndcX, ndcY, float(1.0), float(1.0)));
        const vFar = vFarH.xyz.div(max(abs(vFarH.w), float(0.0001)));
        const linZ = max(perspectiveDepthToViewZ(depthNode, float(camera.near), float(camera.far)).negate(), float(0.001));
        const vPos = vFar.mul(linZ.div(max(abs(vFar.z), float(0.001))));
        return { vPos, linZ };
      };

      // 0.5) v56 Screen-Space Contact Shadows (SSCS — high: 6 steps, ultra: 8 steps)
      //      Grounds tires, rocks, grass roots & log edges with crisp micro-occlusion; zero extra RTTs.
      const csSteps = qCfg.contactShadowSteps | 0;
      if (csSteps > 0 && scenePassDepthTex && typeof Loop === 'function' && typeof int === 'function' && typeof perspectiveDepthToViewZ === 'function') {
        const csDepth = scenePassDepthTex.sample(screenUV).r;
        const { vPos: csViewPos, linZ: csLinZ } = reconstructViewPos(screenUV, csDepth);
        const csSkyMask = float(1.0).sub(smoothstep(0.9995, 0.99995, csDepth));
        const csNearGuard = smoothstep(0.65, 1.35, csLinZ); // protects FPV handlebars & gloves
        const csFarFade = float(1.0).sub(smoothstep(14.0, 24.0, csLinZ));
        const csMask = csSkyMask.mul(csNearGuard).mul(csFarFade);

        const csPixel = screenCoordinate ? screenCoordinate.xy : screenUV.mul(screenSize);
        const csIgn = fract(float(52.9829189).mul(fract(dot(csPixel, vec2(0.06711056, 0.00583715)))));

        const csRayLen = clamp(csLinZ.mul(0.065), 0.16, 0.65);
        const csStepSize = csRayLen.div(float(csSteps));
        const csThickness = max(float(0.06), csLinZ.mul(0.018));

        const csT = csStepSize.mul(csIgn.add(0.25)).toVar();
        const csOccMax = float(0.0).toVar();

        Loop({ start: int(0), end: int(csSteps), type: 'int', condition: '<' }, () => {
          const samplePos = csViewPos.add(uSunDirView.mul(csT));
          const clipH = uProjMat.mul(vec4(samplePos, float(1.0)));
          const invW = float(1.0).div(max(abs(clipH.w), float(0.0001)));
          const sU = clipH.x.mul(invW).mul(0.5).add(0.5);
          const sVRaw = clipH.y.mul(invW).mul(0.5).add(0.5);
          const sV = isNodeYFlip ? float(1.0).sub(sVRaw) : sVRaw;

          const inBounds = step(float(0.002), sU).mul(step(sU, float(0.998)))
            .mul(step(float(0.002), sV)).mul(step(sV, float(0.998)));
          const sUV = clamp(vec2(sU, sV), vec2(0.002, 0.002), vec2(0.998, 0.998));
          const sDepth = scenePassDepthTex.sample(sUV).r;
          const sceneZ = max(perspectiveDepthToViewZ(sDepth, float(camera.near), float(camera.far)).negate(), float(0.001));
          const rayZ = samplePos.z.negate();
          const dz = rayZ.sub(sceneZ);

          const hit = smoothstep(float(0.012), float(0.034), dz)
            .mul(float(1.0).sub(smoothstep(csThickness.mul(0.62), csThickness, dz)))
            .mul(inBounds);
          csOccMax.assign(max(csOccMax, hit));
          csT.addAssign(csStepSize);
        });

        const csFactor = float(1.0).sub(csOccMax.mul(uContactShadowStrength).mul(csMask));
        colorNode = vec4(colorNode.rgb.mul(csFactor), colorNode.a);
      }

      // 0.7) v56 Lightweight 1-Bounce SSGI (high: 6 taps, ultra: 8 taps, half-res RTT + bilateral upsample)
      //      Adds warm dirt/rock bounce light into shadows and cool sky fill into forest crevices.
      const ssgiTaps = qCfg.ssgiTaps | 0;
      const canBuildSsgi = Boolean(
        ssgiTaps > 0 &&
        scenePassDepthTex &&
        typeof Loop === 'function' &&
        typeof int === 'function' &&
        typeof sqrt === 'function' &&
        typeof perspectiveDepthToViewZ === 'function'
      );
      if (canBuildSsgi) {
        const buildSsgiNode = () => {
          const gDepth = scenePassDepthTex.sample(screenUV).r;
          const { vPos: gViewPos, linZ: gLinZ } = reconstructViewPos(screenUV, gDepth);
          const gNonSky = float(1.0).sub(smoothstep(0.9994, 0.9999, gDepth));
          const gNearGuard = smoothstep(0.50, 1.25, gLinZ);
          const gFarFade = float(1.0).sub(smoothstep(uSsgiMaxDist.mul(0.65), uSsgiMaxDist, gLinZ));

          // Signed view-space normal: MRT normalView when GTAO is active (verified signed [-1,1]),
          // or analytic dFdx/dFdy view-position cross product when running non-MRT (gtao=0).
          let viewN;
          if (scenePassNormalTex && typeof scenePassNormalTex.sample === 'function') {
            const rawN = scenePassNormalTex.sample(screenUV).xyz;
            viewN = rawN.div(max(length(rawN), float(0.0001)));
          } else if (typeof dFdx === 'function' && typeof dFdy === 'function' && typeof cross === 'function') {
            const dpdx = dFdx(gViewPos);
            const dpdy = dFdy(gViewPos);
            const nCross = cross(dpdx, dpdy);
            const nNorm = nCross.div(max(length(nCross), float(0.0001)));
            // Flip so normal faces the camera (+Z in right-handed view space)
            const flipSign = nNorm.z.lessThan(0.0).select(float(-1.0), float(1.0));
            viewN = nNorm.mul(flipSign);
          } else {
            viewN = vec3(0.0, 0.0, 1.0);
          }

          const gPixel = screenCoordinate ? screenCoordinate.xy : screenUV.mul(screenSize);
          const gIgn = fract(float(52.9829189).mul(fract(dot(gPixel, vec2(0.06711056, 0.00583715)))));
          const aspect = max(screenSize.x, float(1.0)).div(max(screenSize.y, float(1.0)));

          const giAccum = vec3(0.0, 0.0, 0.0).toVar();
          const giWeight = float(0.001).toVar();
          const tapAngle = gIgn.mul(6.2831853).toVar();
          const tapFrac = float(0.5).div(float(ssgiTaps)).toVar();
          const fracStep = float(1.0).div(float(ssgiTaps));

          Loop({ start: int(0), end: int(ssgiTaps), type: 'int', condition: '<' }, () => {
            const rNorm = sqrt(max(tapFrac, float(0.0001)));
            const rUV = uSsgiRadius.mul(float(0.22).add(rNorm.mul(0.78)));
            const offsetUV = vec2(cos(tapAngle).mul(rUV).div(aspect), sin(tapAngle).mul(rUV));
            const tapUV = clamp(screenUV.add(offsetUV), vec2(0.002, 0.002), vec2(0.998, 0.998));

            const tapDepth = scenePassDepthTex.sample(tapUV).r;
            const tapNonSky = float(1.0).sub(smoothstep(0.9994, 0.9999, tapDepth));
            const { vPos: tapViewPos } = reconstructViewPos(tapUV, tapDepth);

            const diff = tapViewPos.sub(gViewPos);
            const dist2 = dot(diff, diff);
            const dist = sqrt(max(dist2, float(0.0001)));
            const dir = diff.div(dist);

            const nDot = max(dot(viewN, dir), float(0.0));
            const falloff = float(1.0).div(float(1.0).add(dist2.mul(0.20)))
              .mul(float(1.0).sub(smoothstep(float(2.4), float(9.5), dist)));

            // Firefly clamp at 1.6 keeps specular sun glints from flickering in indirect bounce
            const tapCol = min(scenePassTex.sample(tapUV).rgb, vec3(1.6, 1.6, 1.6));
            const w = nDot.mul(falloff).mul(tapNonSky);
            giAccum.addAssign(tapCol.mul(w));
            giWeight.addAssign(falloff.mul(tapNonSky).mul(0.65).add(0.05));

            tapAngle.addAssign(float(2.3999632)); // golden angle
            tapFrac.addAssign(fracStep);
          });

          const giRaw = giAccum.div(max(giWeight, float(0.001)));
          // Subtle warm dirt/rock bounce lift + cool sky crevice fill
          const giTinted = giRaw.mul(vec3(1.06, 1.00, 0.94));
          const giMask = gNonSky.mul(gNearGuard).mul(gFarFade);
          return vec4(giTinted.mul(giMask), float(1.0));
        };

        let ssgiRadianceRGB = null;
        const ssgiScale = qCfg.ssgiScale || 0.5;
        if (!this._rttFailed && typeof rtt === 'function' && qCfg.bilateralUpsample && ssgiScale > 0.05 && ssgiScale < 0.99) {
          try {
            const drawW = Math.max(1, Math.round((this.renderer.domElement.width || 1280) * ssgiScale));
            const drawH = Math.max(1, Math.round((this.renderer.domElement.height || 720) * ssgiScale));
            const ssgiRawRtt = rtt(buildSsgiNode(), drawW, drawH, { type: THREE.HalfFloatType, depthBuffer: false });
            this._ssgiRtt = ssgiRawRtt;

            const texel = vec2(
              float(1.0).div(max(screenSize.x, float(1.0))),
              float(1.0).div(max(screenSize.y, float(1.0)))
            ).mul(float(1.0 / ssgiScale));
            const cDepth = scenePassDepthTex.sample(screenUV).r;
            const cViewZ = perspectiveDepthToViewZ(cDepth, float(camera.near), float(camera.far)).negate();
            const depthSigma = max(cViewZ.mul(0.04), float(0.8));

            const tapOffsets = [
              vec2(float(0.0), float(0.0)),
              vec2(texel.x.negate(), float(0.0)),
              vec2(texel.x, float(0.0)),
              vec2(float(0.0), texel.y.negate()),
              vec2(float(0.0), texel.y),
            ];
            const spatialWeights = [0.36, 0.16, 0.16, 0.16, 0.16];
            let accumGi = vec3(0.0, 0.0, 0.0);
            let wSumGi = float(0.0001);
            for (let i = 0; i < 5; i++) {
              const uvT = clamp(screenUV.add(tapOffsets[i]), vec2(0.002, 0.002), vec2(0.998, 0.998));
              const sRGB = ssgiRawRtt.sample(uvT).rgb;
              const sDepth = scenePassDepthTex.sample(uvT).r;
              const sViewZ = perspectiveDepthToViewZ(sDepth, float(camera.near), float(camera.far)).negate();
              const dz = abs(sViewZ.sub(cViewZ)).div(depthSigma);
              const w = float(spatialWeights[i]).mul(exp(dz.mul(dz).mul(-1.0)));
              accumGi = accumGi.add(sRGB.mul(w));
              wSumGi = wSumGi.add(w);
            }
            ssgiRadianceRGB = accumGi.div(wSumGi);
          } catch (ssgiErr) {
            console.warn('[TSLPostProcessPipeline] Half-res SSGI RTT unavailable, using inline SSGI:', ssgiErr?.message || ssgiErr);
            this._ssgiRtt = null;
          }
        }
        if (!ssgiRadianceRGB) {
          ssgiRadianceRGB = buildSsgiNode().rgb;
        }

        // Highlight protection so sunlit snow/sky stays crisp while shadows gain warm indirect bounce
        const baseGiLuma = dot(colorNode.rgb, vec3(0.2126, 0.7152, 0.0722));
        const giHighlightDamp = float(1.0).sub(smoothstep(0.62, 1.32, baseGiLuma).mul(0.66));
        colorNode = vec4(colorNode.rgb.add(ssgiRadianceRGB.mul(uSsgiStrength).mul(giHighlightDamp)), colorNode.a);
        this._ssgiActive = true;
        if (!this._ssgiLoggedOnce) {
          this._ssgiLoggedOnce = true;
          console.info(
            `[APEX DH-29] v56 1-Bounce SSGI + SSCS active (SSGI ${ssgiTaps} taps ${this._ssgiRtt ? 'half-res bilateral' : 'inline'}, SSCS ${csSteps} steps, normals: ${scenePassNormalTex ? 'MRT' : 'dFdx/dFdy'})`
          );
        }
      }

      // 1) Dual-Layer Physical Aerial Perspective (Rayleigh + Mie + 3D Drifting Forest Mist) on high/ultra
      //    or lightweight Depth-Based Valley Mist on medium (strictly masked off sky dome)
      if (scenePassDepthTex && typeof perspectiveDepthToViewZ === 'function' && (qCfg.valleyFogStrength || 0) > 0.001) {
        const fogDepth = scenePassDepthTex.sample(screenUV).r;
        const nonSkyMask = float(1.0).sub(smoothstep(0.99985, 0.99995, fogDepth));
        const hazeScale = clamp(uHazeStrength.mul(2.8).add(0.52), 0.40, 1.42);

        if (qCfg.aerialPerspective && typeof normalize === 'function') {
          const { worldDir, worldDist } = reconstructWorldRay(screenUV, fogDepth);
          const worldPos = uCamPos.add(worldDir.mul(min(worldDist, float(1400.0))));
          const relY = worldPos.y.sub(uRefElevation);

          // 2-octave trigonometric gyroid 3D drifting forest mist (zero NaN risk)
          const pMist = worldPos.mul(0.020).add(vec3(uTime.mul(0.045), uTime.mul(0.008), uTime.mul(-0.028)));
          const mOct1 = dot(sin(pMist), cos(pMist.yzx));
          const pMist2 = pMist.mul(2.07).add(vec3(float(1.7), float(-2.3), float(0.9)));
          const mOct2 = dot(sin(pMist2), cos(pMist2.zxy)).mul(0.5);
          const mistRaw = mOct1.add(mOct2).div(4.5).mul(0.5).add(0.5);
          const mistField = smoothstep(0.26, 0.82, mistRaw);
          const mistBand = smoothstep(32.0, 95.0, worldDist)
            .mul(float(1.0).sub(smoothstep(320.0, 560.0, worldDist)));
          const mistMod = mix(float(1.0), float(0.62).add(mistField.mul(0.76)), mistBand.mul(float(qCfg.mistNoiseStrength || 0.42)));

          // Layer A: Lower warm golden Mie valley mist (anchored dynamically to rider elevation)
          const mieHeight = exp(max(relY.add(20.0), float(0.0)).negate().div(64.0));
          const mieOptical = float(1.0).sub(exp(max(worldDist.sub(36.0), float(0.0)).negate().mul(float(qCfg.mieDensity || 0.0034))))
            .mul(mieHeight)
            .mul(mistMod);

          // Layer B: Upper cool Rayleigh alpine blue for distant ridges & peaks
          const rayleighHeight = smoothstep(-28.0, 145.0, relY).mul(0.65).add(0.35);
          const rayleighOptical = float(1.0).sub(exp(max(worldDist.sub(92.0), float(0.0)).negate().mul(float(qCfg.rayleighDensity || 0.0012))))
            .mul(rayleighHeight);

          // Directional Mie forward glow in 3D (works smoothly across full 360°)
          const sunCos = clamp(dot(worldDir, uSunDirWorld), -1.0, 1.0);
          const sunMie = pow(max(sunCos.mul(0.5).add(0.5), float(0.0001)), float(3.2));

          const rayleighTint = vec3(0.47, 0.63, 0.87);
          const mieCoolBase = vec3(0.74, 0.72, 0.76);
          const mieWarmSun = uSunColor.mul(vec3(1.14, 0.88, 0.56));
          const mieTint = mix(mieCoolBase, mieWarmSun, clamp(sunMie.mul(0.88).add(0.24), 0.0, 1.0));

          const combinedRay = clamp(rayleighOptical.mul(uValleyFogStrength).mul(hazeScale).mul(0.88), 0.0, 0.44);
          const combinedMie = clamp(mieOptical.mul(uValleyFogStrength).mul(hazeScale).mul(1.06), 0.0, 0.50);

          const afterRayleigh = mix(colorNode.rgb, rayleighTint, combinedRay.mul(nonSkyMask));
          const afterMie = mix(afterRayleigh, mieTint, combinedMie.mul(nonSkyMask));
          colorNode = vec4(afterMie, colorNode.a);
        } else {
          const fogViewZ = typeof this._scenePass.getViewZNode === 'function'
            ? this._scenePass.getViewZNode('depth')
            : perspectiveDepthToViewZ(fogDepth, float(camera.near), float(camera.far));
          const fogDist = max(fogViewZ.negate(), float(0.0));
          const distMask = smoothstep(45.0, 320.0, fogDist);
          const valleyY = isNodeYFlip ? screenUV.y : float(1.0).sub(screenUV.y);
          const heightMask = float(0.55).add(smoothstep(0.18, 0.78, valleyY).mul(0.45));
          const fogOpticalDepth = distMask.mul(heightMask).mul(nonSkyMask);
          const fogAmount = clamp(
            float(1.0).sub(exp(fogOpticalDepth.mul(-1.30)))
              .mul(uValleyFogStrength)
              .mul(hazeScale),
            0.0,
            0.46
          );
          const sunGlow = exp(rayDist.mul(-2.4)).mul(sunFaceFade);
          const coolMistTint = vec3(0.58, 0.68, 0.84);
          const warmMistTint = uSunColor.mul(vec3(1.10, 0.86, 0.56));
          const mistColor = mix(coolMistTint, warmMistTint, clamp(sunGlow.mul(0.85).add(0.28), 0.0, 1.0));
          colorNode = vec4(mix(colorNode.rgb, mistColor, fogAmount), colorNode.a);
        }
      }

      // 1.5) v55 TRUE 3D WORLD-SPACE CSM VOLUMETRIC RAYMARCHING (high/ultra)
      //      Samples live CSMShadowNode depthTextures via hardware .compare(z) with
      //      branchless cascade selection, IGN dithering, Henyey-Greenstein + side-scatter floor,
      //      3D drifting forest mist, and half-res RTT + 5-tap depth-aware bilateral upsample.
      const csmLights = this._csmShadow?.lights;
      const depthTex0 = csmLights?.[0]?.shadow?.map?.depthTexture || null;
      const depthTex1 = csmLights?.[1]?.shadow?.map?.depthTexture || null;
      const depthTex2 = (qCfg.volUseCascade2 ? csmLights?.[2]?.shadow?.map?.depthTexture : null) || null;
      const volSteps = qCfg.volSteps | 0;
      const canBuildVol = Boolean(
        !this._volFailed &&
        volSteps > 0 &&
        scenePassDepthTex &&
        depthTex0 &&
        depthTex1 &&
        typeof texture === 'function' &&
        typeof Loop === 'function' &&
        typeof int === 'function' &&
        typeof perspectiveDepthToViewZ === 'function'
      );

      if (canBuildVol) {
        const isWebGPU = this.renderer.coordinateSystem === webgpuMod.WebGPUCoordinateSystem;
        const useCascade2 = Boolean(depthTex2);

        const sampleCascade = (dTex, sMat, wPos, biasZ) => {
          const projH = sMat.mul(vec4(wPos, float(1.0)));
          const proj = projH.xyz.div(max(abs(projH.w), float(0.0001)));
          const u = proj.x;
          const v = float(1.0).sub(proj.y); // matches r178 ShadowNode.setupShadowCoord()
          const zRaw = isWebGPU ? proj.z.mul(2.0).sub(1.0) : proj.z; // WebGPU Z un-bias
          const z = zRaw.sub(biasZ);
          const inBounds = u.greaterThanEqual(0.0).and(u.lessThanEqual(1.0))
            .and(v.greaterThanEqual(0.0)).and(v.lessThanEqual(1.0))
            .and(zRaw.greaterThanEqual(0.0)).and(zRaw.lessThanEqual(1.0));
          const uvClamped = clamp(vec2(u, v), vec2(0.001, 0.001), vec2(0.999, 0.999));
          const lit = texture(dTex, uvClamped).compare(z);
          return inBounds.select(lit, float(1.0));
        };

        const buildVolShaftNode = () => {
          const vDepth = scenePassDepthTex.sample(screenUV).r;
          const { worldDir, worldDist } = reconstructWorldRay(screenUV, vDepth);
          const marchDist = min(worldDist, uVolMaxDist);

          const pCoord = screenCoordinate ? screenCoordinate.xy : screenUV.mul(screenSize);
          const ign = fract(float(52.9829189).mul(fract(dot(pCoord, vec2(0.06711056, 0.00583715)))));

          // Henyey-Greenstein Mie forward phase (g = 0.72) + side-scatter floor for 90°/off-screen forest shafts
          const cosTheta = clamp(dot(worldDir, uSunDirWorld), -1.0, 1.0);
          const g = float(0.72);
          const g2 = g.mul(g);
          const hgBase = max(float(1.0).add(g2).sub(g.mul(2.0).mul(cosTheta)), float(0.0001));
          const hgRaw = float(1.0).sub(g2).div(pow(hgBase, float(1.5)).mul(12.56637));
          const miePhase = clamp(hgRaw.mul(0.88), 0.0, 2.25);
          const phase = max(miePhase, float(0.32));

          const stepLen = marchDist.div(float(volSteps));
          const t = stepLen.mul(ign).toVar();
          const accum = float(0.0).toVar();
          const transmittance = float(1.0).toVar();
          const sigmaExt = float(0.012);

          Loop({ start: int(0), end: int(volSteps), type: 'int', condition: '<' }, () => {
            const samplePos = uCamPos.add(worldDir.mul(t));

            // Branchless cascade compare (100% uniform control flow for WGSL textureSampleCompare)
            const lit0 = sampleCascade(depthTex0, uCascadeMat0, samplePos, float(0.0005));
            const lit1 = sampleCascade(depthTex1, uCascadeMat1, samplePos, float(0.0009));
            let vis = t.lessThan(uCascadeSplit0).select(lit0, lit1);
            if (useCascade2) {
              const lit2 = sampleCascade(depthTex2, uCascadeMat2, samplePos, float(0.0015));
              vis = t.lessThan(uCascadeSplit1).select(vis, lit2);
            }

            // 3D drifting forest mist density modulation
            const pm = samplePos.mul(0.052).add(vec3(uTime.mul(0.16), uTime.mul(0.025), uTime.mul(-0.10)));
            const mistWave = sin(pm.x.mul(1.7).add(cos(pm.z.mul(1.3))))
              .mul(cos(pm.z.mul(1.9).sub(sin(pm.y.mul(0.8)))));
            const mistMod = float(0.66).add(mistWave.mul(0.34));

            // Height bias: slightly denser sunlit air in the forest canopy & valley floor
            const relStepY = samplePos.y.sub(uRefElevation);
            const canopyHeightBoost = exp(max(relStepY.sub(6.0), float(0.0)).negate().div(38.0)).mul(0.65).add(0.35);

            const nearFade = smoothstep(1.6, 5.5, t);
            const farFade = float(1.0).sub(smoothstep(uVolMaxDist.mul(0.72), uVolMaxDist, t));
            const density = mistMod.mul(canopyHeightBoost).mul(nearFade).mul(farFade);

            const stepAtten = exp(stepLen.negate().mul(sigmaExt).mul(density));
            accum.addAssign(vis.mul(density).mul(transmittance).mul(stepLen));
            transmittance.mulAssign(stepAtten);
            t.addAssign(stepLen);
          });

          const volRaw = accum.div(max(uVolMaxDist.mul(0.46), float(1.0))).mul(phase);
          const volSoft = volRaw.div(volRaw.add(0.42)).mul(1.32);

          // Warm golden-amber volumetric tint + highlight protection
          const volTint = mix(vec3(1.08, 0.86, 0.56), vec3(1.02, 0.72, 0.48), float(0.35));
          const volRGB = uSunColor.mul(volTint).mul(volSoft).mul(uVolStrength);
          return vec4(volRGB, float(1.0));
        };

        let volRadianceRGB = null;
        const volScale = qCfg.volScale || 0.5;
        if (!this._rttFailed && typeof rtt === 'function' && qCfg.bilateralUpsample && volScale > 0.05 && volScale < 0.99) {
          try {
            const drawW = Math.max(1, Math.round((this.renderer.domElement.width || 1280) * volScale));
            const drawH = Math.max(1, Math.round((this.renderer.domElement.height || 720) * volScale));
            const volRawRtt = rtt(buildVolShaftNode(), drawW, drawH, { type: THREE.HalfFloatType, depthBuffer: false });
            this._volRtt = volRawRtt;

            // 5-tap depth-aware bilateral upsample (preserves razor-sharp spruce needles)
            const texel = vec2(
              float(1.0).div(max(screenSize.x, float(1.0))),
              float(1.0).div(max(screenSize.y, float(1.0)))
            ).mul(float(1.0 / volScale));

            const cDepth = scenePassDepthTex.sample(screenUV).r;
            const cViewZ = perspectiveDepthToViewZ(cDepth, float(camera.near), float(camera.far)).negate();
            const depthSigma = max(cViewZ.mul(0.045), float(1.2));

            const tapOffsets = [
              vec2(float(0.0), float(0.0)),
              vec2(texel.x.negate(), float(0.0)),
              vec2(texel.x, float(0.0)),
              vec2(float(0.0), texel.y.negate()),
              vec2(float(0.0), texel.y),
            ];
            const spatialWeights = [0.36, 0.16, 0.16, 0.16, 0.16];
            let accumUp = vec3(0.0, 0.0, 0.0);
            let weightSum = float(0.0001);

            for (let i = 0; i < 5; i++) {
              const uvT = clamp(screenUV.add(tapOffsets[i]), vec2(0.002, 0.002), vec2(0.998, 0.998));
              const sRGB = volRawRtt.sample(uvT).rgb;
              const sDepth = scenePassDepthTex.sample(uvT).r;
              const sViewZ = perspectiveDepthToViewZ(sDepth, float(camera.near), float(camera.far)).negate();
              const dz = abs(sViewZ.sub(cViewZ)).div(depthSigma);
              const w = float(spatialWeights[i]).mul(exp(dz.mul(dz).mul(-1.0)));
              accumUp = accumUp.add(sRGB.mul(w));
              weightSum = weightSum.add(w);
            }
            volRadianceRGB = accumUp.div(weightSum);
          } catch (rttErr) {
            console.warn('[TSLPostProcessPipeline] Half-res volumetric RTT unavailable, using inline 3D raymarch:', rttErr?.message || rttErr);
            this._rttFailed = true;
            this._volRtt = null;
          }
        }

        if (!volRadianceRGB) {
          volRadianceRGB = buildVolShaftNode().rgb;
        }

        // Highlight clip protection before additive blend
        const baseVolLuma = dot(colorNode.rgb, vec3(0.2126, 0.7152, 0.0722));
        const volHighlightDamp = float(1.0).sub(smoothstep(0.74, 1.40, baseVolLuma).mul(0.62));
        colorNode = vec4(colorNode.rgb.add(volRadianceRGB.mul(volHighlightDamp)), colorNode.a);

        this._volActive = true;
        this._volBoundTex0 = depthTex0;
        this._volBoundTex1 = depthTex1;
        this._volBoundTex2 = depthTex2;
        if (!this._volLoggedOnce) {
          this._volLoggedOnce = true;
          console.info(
            `[APEX DH-29] v55 3D CSM Volumetrics active (${volSteps} steps, ${useCascade2 ? 3 : 2} cascades, ${this._volRtt ? 'half-res bilateral' : 'inline'})`
          );
        }
      } else {
        // Fallback: boost 2D screen-space god rays to full strength when 3D CSM volumetrics aren't active
        uGodRayStrength.value = qCfg.godRayFallbackStrength ?? qCfg.godRayStrength ?? 0.0;
      }

      // 2) AAA Depth-Occluded Screen-Space Crepuscular God Rays
      //    (Full primary on medium; subtle sun-core boost on high/ultra when 3D CSM volumetrics are active)
      const rayTaps = qCfg.godRayTaps | 0;
      if (rayTaps > 0 && typeof Loop === 'function' && typeof int === 'function') {
        const stepScale = float(0.90).div(float(rayTaps));
        const deltaUV = toSun.mul(stepScale);

        // Interleaved Gradient Noise (Jimenez 2014) — silky volumetric shafts without white-noise grain
        const pixelPos = screenCoordinate ? screenCoordinate.xy : screenUV.mul(screenSize);
        const ign = fract(
          float(52.9829189).mul(
            fract(dot(pixelPos, vec2(0.06711056, 0.00583715)))
          )
        );

        const sampleUV = screenUV.add(deltaUV.mul(ign)).toVar();
        const shaftAccum = float(0.0).toVar();
        const decay = float(1.0).toVar();
        const decayStep = float(Math.pow(0.895, 12 / rayTaps));

        Loop({ start: int(0), end: int(rayTaps), type: 'int', condition: '<' }, () => {
          const clampedUV = clamp(sampleUV, vec2(0.002, 0.002), vec2(0.998, 0.998));
          const tapRGB = scenePassTex.sample(clampedUV).rgb;
          const tapLuma = dot(tapRGB, vec3(0.2126, 0.7152, 0.0722));

          // Gate every tap with true depth-buffer sky occlusion so spruce branches & peaks carve crisp shafts
          const occlusionMask = scenePassDepthTex
            ? smoothstep(0.9988, 0.9997, scenePassDepthTex.sample(clampedUV).r)
            : smoothstep(0.58, 1.25, tapLuma);

          const brightMask = smoothstep(0.42, 1.12, tapLuma);
          const tapEnergy = clamp(tapLuma, 0.0, 1.45).mul(brightMask).mul(occlusionMask);
          shaftAccum.addAssign(tapEnergy.mul(decay));
          decay.mulAssign(decayStep);
          sampleUV.addAssign(deltaUV);
        });

        // Henyey-Greenstein Mie forward-scattering phase (g = 0.72, WGSL-safe pow base)
        const cosTheta = clamp(float(1.0).sub(rayDist.mul(1.15)), -1.0, 1.0);
        const g = float(0.72);
        const g2 = g.mul(g);
        const hgDenomBase = max(float(1.0).add(g2).sub(g.mul(2.0).mul(cosTheta)), float(0.0001));
        const hgPhaseRaw = float(1.0).sub(g2).div(pow(hgDenomBase, float(1.5)).mul(12.56637));
        const hgPhase = clamp(hgPhaseRaw.mul(0.85), 0.18, 2.25);

        const radialFade = float(1.0).sub(smoothstep(0.03, 1.25, rayDist));
        const shaftRaw = shaftAccum.div(float(rayTaps)).mul(radialFade).mul(hgPhase);
        const shaftSoft = shaftRaw.div(shaftRaw.add(0.38)).mul(1.42);

        // Warm golden core -> peach-amber outer shaft tint + highlight clip protection
        const warmthMix = smoothstep(0.06, 0.88, rayDist);
        const shaftTint = mix(vec3(1.12, 0.90, 0.56), vec3(1.04, 0.66, 0.46), warmthMix);
        const baseLuma = dot(colorNode.rgb, vec3(0.2126, 0.7152, 0.0722));
        const highlightDamp = float(1.0).sub(smoothstep(0.70, 1.35, baseLuma).mul(0.68));

        const godRayRGB = uSunColor
          .mul(shaftTint)
          .mul(shaftSoft)
          .mul(sunFaceFade)
          .mul(highlightDamp)
          .mul(uGodRayStrength);
        colorNode = vec4(colorNode.rgb.add(godRayRGB), colorNode.a);
      }

      // Subtle HDR Bloom (sun highlights, sky, specular glints)
      if (this._bloomMod?.bloom && qCfg.bloomStrength > 0.001) {
        const bloomNode = this._bloomMod.bloom(
          colorNode,
          qCfg.bloomStrength,
          qCfg.bloomRadius,
          qCfg.bloomThreshold
        );
        this._bloomNode = bloomNode;
        colorNode = colorNode.add(bloomNode);
      }

      // 3) v54 Helmet-cam Anamorphic Sun Flare + 3 Soft Iris Ghosts (after Bloom, before CA)
      if ((qCfg.flareStrength || 0.0) > 0.001) {
        const aspect = max(screenSize.x, float(1.0)).div(max(screenSize.y, float(1.0)));

        // 5-tap cross occlusion test against scenePassDepth (dynamically strobes through spruce canopies)
        let sunUnoccluded = float(1.0);
        if (scenePassDepthTex && typeof scenePassDepthTex.sample === 'function') {
          const rX = float(0.014).div(aspect);
          const rY = float(0.014);
          const uvC = clamp(uSunScreenPos, vec2(0.002, 0.002), vec2(0.998, 0.998));
          const uvL = clamp(uSunScreenPos.sub(vec2(rX, float(0.0))), vec2(0.002, 0.002), vec2(0.998, 0.998));
          const uvR = clamp(uSunScreenPos.add(vec2(rX, float(0.0))), vec2(0.002, 0.002), vec2(0.998, 0.998));
          const uvD = clamp(uSunScreenPos.sub(vec2(float(0.0), rY)), vec2(0.002, 0.002), vec2(0.998, 0.998));
          const uvU = clamp(uSunScreenPos.add(vec2(float(0.0), rY)), vec2(0.002, 0.002), vec2(0.998, 0.998));

          const occC = step(float(0.9990), scenePassDepthTex.sample(uvC).r);
          const occL = step(float(0.9990), scenePassDepthTex.sample(uvL).r);
          const occR = step(float(0.9990), scenePassDepthTex.sample(uvR).r);
          const occD = step(float(0.9990), scenePassDepthTex.sample(uvD).r);
          const occU = step(float(0.9990), scenePassDepthTex.sample(uvU).r);

          sunUnoccluded = occC.mul(0.36)
            .add(occL.add(occR).add(occD).add(occU).mul(0.16));
        }

        const sunEdgeX = float(1.0).sub(smoothstep(0.42, 0.62, abs(uSunScreenPos.x.sub(0.5))));
        const sunEdgeY = float(1.0).sub(smoothstep(0.42, 0.62, abs(uSunScreenPos.y.sub(0.5))));
        const sunOnScreen = sunEdgeX.mul(sunEdgeY);
        const flareGate = sunFaceFade.mul(sunUnoccluded).mul(sunOnScreen).mul(uFlareStrength);

        // Tight warm golden-amber horizontal anamorphic streak
        const sunDelta = screenUV.sub(uSunScreenPos);
        const adx = abs(sunDelta.x).mul(aspect);
        const ady = abs(sunDelta.y);
        const streakCoreY = exp(ady.mul(-85.0));
        const streakHaloY = exp(ady.mul(-26.0));
        const streakWideX = exp(adx.mul(-2.2));
        const streakCoreX = exp(adx.mul(-7.5));
        const screenEdgeMask = float(1.0).sub(smoothstep(0.46, 0.50, abs(screenUV.x.sub(0.5))));

        const anamorphicEnergy = streakCoreY.mul(streakWideX).mul(0.16)
          .add(streakHaloY.mul(streakCoreX).mul(0.065))
          .mul(screenEdgeMask);
        const anamorphicTint = mix(vec3(1.0, 0.62, 0.24), vec3(1.06, 0.90, 0.64), streakCoreX);
        const anamorphicRGB = uSunColor.mul(anamorphicTint).mul(anamorphicEnergy);

        // Three restrained optical iris ghosts mirrored across screen center (0.5, 0.5)
        const sunAxis = uSunScreenPos.sub(vec2(0.5, 0.5));
        const ghostShape = (pos, radius, ringWeight, softness) => {
          const d = length(screenUV.sub(pos).mul(vec2(aspect, float(1.0))));
          const disc = float(1.0).sub(smoothstep(radius.mul(0.35), radius, d));
          const ring = smoothstep(radius.mul(0.52), radius.mul(0.84), d)
            .mul(float(1.0).sub(smoothstep(radius.mul(0.84), radius.mul(softness), d)));
          return disc.mul(float(1.0).sub(ringWeight)).add(ring.mul(ringWeight));
        };

        const g1Pos = vec2(0.5, 0.5).sub(sunAxis.mul(0.42));
        const g1RGB = vec3(1.0, 0.78, 0.42).mul(ghostShape(g1Pos, float(0.055), float(0.45), float(1.18))).mul(0.042);

        const g2Pos = vec2(0.5, 0.5).sub(sunAxis.mul(0.88));
        const g2RGB = vec3(0.98, 0.56, 0.48).mul(ghostShape(g2Pos, float(0.095), float(0.75), float(1.22))).mul(0.032);

        const g3Pos = vec2(0.5, 0.5).sub(sunAxis.mul(1.38));
        const g3RGB = vec3(0.44, 0.78, 0.96).mul(ghostShape(g3Pos, float(0.130), float(0.65), float(1.25))).mul(0.024);

        const ghostAxisFade = smoothstep(0.05, 0.28, length(sunAxis));
        const ghostsRGB = g1RGB.add(g2RGB).add(g3RGB).mul(ghostAxisFade);

        // Subtle warm lens veil glow near sun (WGSL-safe pow base)
        const sunDistAspect = length(sunDelta.mul(vec2(aspect, float(1.0))));
        const veilBase = clamp(float(1.0).sub(sunDistAspect.mul(1.35)), 0.0, 1.0);
        const veilGlow = pow(max(veilBase, float(0.0001)), float(2.8)).mul(0.085);
        const veilRGB = uSunColor.mul(vec3(1.04, 0.84, 0.56)).mul(veilGlow);

        const flareRGB = anamorphicRGB.add(ghostsRGB).add(veilRGB).mul(flareGate);
        colorNode = vec4(colorNode.rgb.add(flareRGB), colorNode.a);
      }

      // v53 Zero-extra-pass radial edge chromatic aberration on High/Ultra (>52 km/h + landing pulse)
      // Masked by smoothstep(0.32, 0.92, distFromCenter) so center/handlebars stay 100% tack-sharp.
      const wantCa = qCfg.caBase > 0 || qCfg.caSpeedScale > 0;
      if (wantCa) {
        const caOffset = screenUV.sub(vec2(0.5, 0.5));
        const caDist = length(caOffset);
        const edgeMask = smoothstep(0.32, 0.92, caDist);
        const caAmt = uCaStrength.add(uLandingPulse.mul(0.0045)).mul(edgeMask);
        const caShift = caOffset.mul(caAmt);
        const caUvR = clamp(screenUV.add(caShift), vec2(0.002, 0.002), vec2(0.998, 0.998));
        const caUvB = clamp(screenUV.sub(caShift), vec2(0.002, 0.002), vec2(0.998, 0.998));
        const caBaseSample = scenePassTex.sample(screenUV);
        const fringeR = scenePassTex.sample(caUvR).r.sub(caBaseSample.r);
        const fringeB = scenePassTex.sample(caUvB).b.sub(caBaseSample.b);
        colorNode = vec4(
          colorNode.rgb.add(vec3(fringeR, float(0.0), fringeB)),
          colorNode.a
        );
      }

      // 4) v56 Cinematic Vogel-Disk Depth of Field (Menu / Photo / Ragdoll / Landing focus-pull; 0.0 during normal ride)
      const dofTaps = qCfg.dofTaps | 0;
      if (dofTaps > 0 && scenePassDepthTex && typeof Loop === 'function' && typeof int === 'function' && typeof sqrt === 'function' && typeof perspectiveDepthToViewZ === 'function') {
        const dCenterDepth = scenePassDepthTex.sample(screenUV).r;
        const dCenterZ = max(perspectiveDepthToViewZ(dCenterDepth, float(camera.near), float(camera.far)).negate(), float(0.05));
        const dNearSafe = smoothstep(0.55, 1.15, dCenterZ);
        const dCocDist = max(abs(dCenterZ.sub(uDofFocusDist)).sub(uDofFocusRange.mul(0.5)), float(0.0));
        const dCoc = clamp(dCocDist.div(max(uDofFocusRange, float(0.5))), 0.0, 1.0).mul(uDofStrength).mul(dNearSafe);

        const maxRadiusUV = vec2(
          float(qCfg.dofMaxRadiusPx || 8.0).div(max(screenSize.x, float(1.0))),
          float(qCfg.dofMaxRadiusPx || 8.0).div(max(screenSize.y, float(1.0)))
        );

        const dPixel = screenCoordinate ? screenCoordinate.xy : screenUV.mul(screenSize);
        const dIgn = fract(float(52.9829189).mul(fract(dot(dPixel, vec2(0.06711056, 0.00583715)))));

        const dofAccum = colorNode.rgb.mul(0.25).toVar();
        const dofW = float(0.25).toVar();
        const vAngle = dIgn.mul(6.2831853).toVar();
        const vIdx = float(0.5).toVar();
        const invTaps = float(1.0).div(float(dofTaps));

        Loop({ start: int(0), end: int(dofTaps), type: 'int', condition: '<' }, () => {
          const rUnit = sqrt(max(vIdx.mul(invTaps), float(0.0001)));
          const tapUV = clamp(
            screenUV.add(vec2(cos(vAngle), sin(vAngle)).mul(maxRadiusUV).mul(rUnit).mul(dCoc)),
            vec2(0.002, 0.002),
            vec2(0.998, 0.998)
          );
          const tDepth = scenePassDepthTex.sample(tapUV).r;
          const tZ = max(perspectiveDepthToViewZ(tDepth, float(camera.near), float(camera.far)).negate(), float(0.05));
          const tCocDist = max(abs(tZ.sub(uDofFocusDist)).sub(uDofFocusRange.mul(0.5)), float(0.0));
          const tCoc = clamp(tCocDist.div(max(uDofFocusRange, float(0.5))), 0.0, 1.0);
          // Foreground leak rejection: don't bleed crisp foreground edges onto blurred background
          const fgInFront = smoothstep(float(0.25), float(1.10), dCenterZ.sub(tZ));
          const fgReject = mix(float(1.0), smoothstep(0.15, 0.55, tCoc), fgInFront);
          const w = fgReject.mul(float(0.85).add(rUnit.mul(0.15)));
          dofAccum.addAssign(scenePassTex.sample(tapUV).rgb.mul(w));
          dofW.addAssign(w);
          vAngle.addAssign(float(2.3999632));
          vIdx.addAssign(float(1.0));
        });

        const dofBlurRGB = dofAccum.div(max(dofW, float(0.001)));
        const dofBlend = smoothstep(0.02, 0.14, dCoc);
        colorNode = vec4(mix(colorNode.rgb, dofBlurRGB, dofBlend), colorNode.a);
      }

      // 5) v57 2-Pass Ping-Pong Linear HDR TAA + 5-Tap AMD FSR-Style RCAS (high/ultra)
      //    Pass 1a: scene + effects -> currHdrRtt (HalfFloat)
      //    Pass 1b: _taaResolvePipeline (outputColorTransform=false) -> ping-pong writeRT (HalfFloat)
      //    Pass 2:  _pipeline samples writeRT -> 5-tap RCAS -> Split-Tone -> AgX -> Vignette -> screen
      let preGradeRGB = colorNode.rgb;
      const wantTaa = Boolean(
        !this._taaFailed &&
        !this._rttFailed &&
        qCfg.taa &&
        scenePassDepthTex &&
        typeof rtt === 'function' &&
        typeof texture === 'function' &&
        typeof perspectiveDepthToViewZ === 'function'
      );

      if (wantTaa) {
        try {
          const drawW = Math.max(1, Math.round(this.renderer.domElement.width || 1280));
          const drawH = Math.max(1, Math.round(this.renderer.domElement.height || 720));
          const rtOpts = {
            type: THREE.HalfFloatType,
            depthBuffer: false,
            stencilBuffer: false,
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            generateMipmaps: false,
          };
          const rtA = new THREE.RenderTarget(drawW, drawH, rtOpts);
          const rtB = new THREE.RenderTarget(drawW, drawH, rtOpts);
          const currHdrRtt = rtt(vec4(colorNode.rgb, float(1.0)), drawW, drawH, {
            type: THREE.HalfFloatType,
            depthBuffer: false,
          });

          const uPrevViewProj = uniform(this._prevViewProjMat);
          const uTaaReset = uniform(1.0);
          const uTaaHistoryTex = texture(rtA.texture);
          const uTaaOutputTex = texture(rtB.texture);
          const uRcasSharpness = uniform(qCfg.rcasSharpness || 0.28);

          this._taaRtA = rtA;
          this._taaRtB = rtB;
          this._taaCurrRtt = currHdrRtt;
          this._taaRenderW = drawW;
          this._taaRenderH = drawH;
          this._uPrevViewProj = uPrevViewProj;
          this._uTaaReset = uTaaReset;
          this._uTaaHistoryTex = uTaaHistoryTex;
          this._uTaaOutputTex = uTaaOutputTex;
          this._uRcasSharpness = uRcasSharpness;

          // YCoCg conversion helpers for artifact-free temporal neighborhood variance clipping
          const rgbToYCoCg = (c) => {
            const y = c.r.mul(0.25).add(c.g.mul(0.5)).add(c.b.mul(0.25));
            const co = c.r.mul(0.5).sub(c.b.mul(0.5));
            const cg = c.r.mul(-0.25).add(c.g.mul(0.5)).sub(c.b.mul(0.25));
            return vec3(y, co, cg);
          };
          const yCoCgToRgb = (c) => {
            const tmp = c.x.sub(c.z);
            const r = tmp.add(c.y);
            const g = c.x.add(c.z);
            const b = tmp.sub(c.y);
            return max(vec3(r, g, b), vec3(0.0, 0.0, 0.0));
          };

          const invScreen = vec2(
            float(1.0).div(max(screenSize.x, float(1.0))),
            float(1.0).div(max(screenSize.y, float(1.0)))
          );

          // Reconstruct world position for temporal reprojection (distant ray for sky pixels)
          const taaDepth = scenePassDepthTex.sample(screenUV).r;
          const { worldDir: taaWorldDir, worldDist: taaWorldDist } = reconstructWorldRay(screenUV, taaDepth);
          const isSkyTaa = step(float(0.9997), taaDepth);
          const reprojDist = mix(min(taaWorldDist, float(1600.0)), float(1500.0), isSkyTaa);
          const taaWorldPos = uCamPos.add(taaWorldDir.mul(reprojDist));

          const prevClip = uPrevViewProj.mul(vec4(taaWorldPos, float(1.0)));
          const prevInvW = float(1.0).div(max(abs(prevClip.w), float(0.0001)));
          const prevU = prevClip.x.mul(prevInvW).mul(0.5).add(0.5);
          const prevVRaw = prevClip.y.mul(prevInvW).mul(0.5).add(0.5);
          const prevV = isNodeYFlip ? float(1.0).sub(prevVRaw) : prevVRaw;
          const prevUV = vec2(prevU, prevV);

          const prevInBounds = step(float(0.001), prevU)
            .mul(step(prevU, float(0.999)))
            .mul(step(float(0.001), prevV))
            .mul(step(prevV, float(0.999)))
            .mul(step(float(0.0001), prevClip.w));
          const safePrevUV = clamp(prevUV, vec2(0.001, 0.001), vec2(0.999, 0.999));
          const velLen = length(prevUV.sub(screenUV));

          // 3x3 neighborhood mean + variance in YCoCg space (kills ghosting on pine needles & spokes)
          const nOffsets = [
            vec2(float(0.0), float(0.0)),
            vec2(invScreen.x.negate(), float(0.0)),
            vec2(invScreen.x, float(0.0)),
            vec2(float(0.0), invScreen.y.negate()),
            vec2(float(0.0), invScreen.y),
            vec2(invScreen.x.negate(), invScreen.y.negate()),
            vec2(invScreen.x, invScreen.y.negate()),
            vec2(invScreen.x.negate(), invScreen.y),
            vec2(invScreen.x, invScreen.y),
          ];
          const currCenterRGB = currHdrRtt.sample(screenUV).rgb;
          let m1 = rgbToYCoCg(currCenterRGB);
          let m2 = m1.mul(m1);
          for (let i = 1; i < 9; i++) {
            const tapUV = clamp(screenUV.add(nOffsets[i]), vec2(0.001, 0.001), vec2(0.999, 0.999));
            const tapY = rgbToYCoCg(currHdrRtt.sample(tapUV).rgb);
            m1 = m1.add(tapY);
            m2 = m2.add(tapY.mul(tapY));
          }
          const meanY = m1.div(9.0);
          const varY = max(m2.div(9.0).sub(meanY.mul(meanY)), vec3(0.00001, 0.00001, 0.00001));
          const sigmaY = sqrt(varY);

          // Velocity-tightened clipping box: rock-solid on static foliage, crisp & ghost-free at 75 km/h
          const gamma = mix(float(1.22), float(0.72), clamp(velLen.mul(28.0), 0.0, 1.0));
          const boxMin = meanY.sub(sigmaY.mul(gamma));
          const boxMax = meanY.add(sigmaY.mul(gamma));

          const histRGB = uTaaHistoryTex.sample(safePrevUV).rgb;
          const histY = clamp(rgbToYCoCg(histRGB), boxMin, boxMax);
          const histClampedRGB = yCoCgToRgb(histY);

          const velAlpha = mix(float(0.11), float(0.24), clamp(velLen.mul(22.0), 0.0, 1.0));
          const validMask = prevInBounds.mul(float(1.0).sub(clamp(uTaaReset, 0.0, 1.0)));
          const blendAlpha = mix(float(1.0), velAlpha, validMask);
          const taaResolvedRGB = mix(histClampedRGB, currCenterRGB, blendAlpha);

          const taaResolvePipeline = new PipelineCtor(this.renderer);
          taaResolvePipeline.outputColorTransform = false;
          taaResolvePipeline.outputNode = vec4(taaResolvedRGB, float(1.0));
          this._taaResolvePipeline = taaResolvePipeline;
          this._taaActive = true;
          this._taaHistoryValid = false;
          this._taaPing = 0;

          // Pass 2 input: 5-tap AMD FSR-style RCAS sharpening on TAA output (restores micro-texture & bark crispness)
          const rcasTexel = vec2(
            float(1.0).div(max(screenSize.x, float(1.0))),
            float(1.0).div(max(screenSize.y, float(1.0)))
          );
          const cE = uTaaOutputTex.sample(screenUV).rgb;
          const cB = uTaaOutputTex.sample(clamp(screenUV.sub(vec2(float(0.0), rcasTexel.y)), vec2(0.001, 0.001), vec2(0.999, 0.999))).rgb;
          const cD = uTaaOutputTex.sample(clamp(screenUV.sub(vec2(rcasTexel.x, float(0.0))), vec2(0.001, 0.001), vec2(0.999, 0.999))).rgb;
          const cF = uTaaOutputTex.sample(clamp(screenUV.add(vec2(rcasTexel.x, float(0.0))), vec2(0.001, 0.001), vec2(0.999, 0.999))).rgb;
          const cH = uTaaOutputTex.sample(clamp(screenUV.add(vec2(float(0.0), rcasTexel.y)), vec2(0.001, 0.001), vec2(0.999, 0.999))).rgb;

          const lumaVec = vec3(0.2126, 0.7152, 0.0722);
          const lE = dot(cE, lumaVec);
          const lB = dot(cB, lumaVec);
          const lD = dot(cD, lumaVec);
          const lF = dot(cF, lumaVec);
          const lH = dot(cH, lumaVec);

          const min4L = min(min(lB, lD), min(lF, lH));
          const max4L = max(max(lB, lD), max(lF, lH));
          const hitMin = min(min4L, lE).div(max(max4L.mul(4.0), float(0.0001)));
          const hitMax = float(1.0).sub(max(max4L, lE)).div(max(float(4.0).mul(min4L).sub(4.0), float(-0.0001)).negate());
          const lobe = max(hitMin.negate(), hitMax.negate());
          const rcasPeak = float(-1.0).div(mix(float(8.0), float(5.0), clamp(uRcasSharpness, 0.0, 1.0)));
          const rcasW = clamp(lobe, rcasPeak, float(0.0)).mul(clamp(uRcasSharpness, 0.0, 1.0));
          const rcasRGB = max(
            cE.add(cB.add(cD).add(cF).add(cH).mul(rcasW)).div(max(float(1.0).add(rcasW.mul(4.0)), float(0.001))),
            vec3(0.0, 0.0, 0.0)
          );
          preGradeRGB = rcasRGB;

          if (!this._taaLoggedOnce) {
            this._taaLoggedOnce = true;
            console.info(
              `[APEX DH-29] v57 TAA + RCAS active (2-pass ping-pong HalfFloat, Halton-8 jitter, RCAS ${(qCfg.rcasSharpness || 0.28).toFixed(2)})`
            );
          }
        } catch (taaErr) {
          console.warn('[TSLPostProcessPipeline] v57 TAA build fallback to direct grade:', taaErr?.message || taaErr);
          this._taaFailed = true;
          this._taaActive = false;
          this._taaResolvePipeline = null;
          preGradeRGB = colorNode.rgb;
        }
      }

      // Golden-hour alpine split-tone + AgX highlight desaturation + speed/impact vignette
      const rgb = preGradeRGB.mul(uExposureBoost);
      const luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
      const shadowMask = float(1.0).sub(smoothstep(0.05, 0.48, luma));
      const highlightMask = smoothstep(0.42, 0.95, luma);

      const coolShadowTint = rgb.mul(uShadowTint);
      const warmHighTint = rgb.mul(uHighlightTint);
      let graded = mix(rgb, coolShadowTint, shadowMask.mul(uSplitTone).mul(0.50));
      graded = mix(graded, warmHighTint, highlightMask.mul(uSplitTone).mul(0.55));

      // v56 AgX-style highlight desaturation & soft-knee filmic rolloff
      if ((qCfg.agxStrength || 0.0) > 0.001) {
        const agxLuma = dot(graded, vec3(0.2126, 0.7152, 0.0722));
        const kneeExcess = max(agxLuma.sub(1.25), float(0.0));
        const compLuma = float(1.25).add(kneeExcess.div(float(1.0).add(kneeExcess.mul(0.85))));
        const kneeBlend = smoothstep(1.20, 1.35, agxLuma);
        const kneeScale = mix(float(1.0), compLuma.div(max(agxLuma, float(0.0001))), kneeBlend);
        const compressed = graded.mul(kneeScale);
        const desatT = smoothstep(0.85, 2.40, agxLuma).mul(uAgxStrength).mul(0.65);
        const warmWhite = vec3(1.0, 0.96, 0.90).mul(min(compLuma, float(1.65)));
        graded = mix(compressed, warmWhite, desatT);
      }

      // Radial vignette (tightens slightly at high speed or landing impact)
      const centered = screenUV.sub(vec2(0.5, 0.5));
      const dist = length(centered.mul(vec2(1.25, 1.05)));
      const vigMask = smoothstep(0.44, 0.99, dist);
      const vigAmt = clamp(uVignette.add(uLandingPulse.mul(0.22)), 0.0, 0.62);
      graded = graded.mul(float(1.0).sub(vigMask.mul(vigAmt)));

      const pipeline = new PipelineCtor(this.renderer);
      pipeline.outputNode = vec4(graded, 1.0);
      this._pipeline = pipeline;
      this._boundScene = scene;
      this._boundCamera = camera;
      this._ready = true;
      this._needsRebuild = false;
    } catch (err) {
      console.warn('[TSLPostProcessPipeline] Build fallback to direct render:', err?.message || err);
      this._initFailed = true;
      this._ready = false;
    }
  }

  setQuality(tier) {
    const next = QUALITY_CONFIGS[tier] ? tier : 'high';
    const prevCfg = QUALITY_CONFIGS[this.quality] || QUALITY_CONFIGS.high;
    const nextCfg = QUALITY_CONFIGS[next];
    const prevHasCa = prevCfg.caBase > 0 || prevCfg.caSpeedScale > 0;
    const nextHasCa = nextCfg.caBase > 0 || nextCfg.caSpeedScale > 0;
    const topologyChanged =
      prevCfg.gtao !== nextCfg.gtao ||
      (nextCfg.gtao && prevCfg.aoScale !== nextCfg.aoScale) ||
      prevHasCa !== nextHasCa ||
      (prevCfg.godRayTaps | 0) !== (nextCfg.godRayTaps | 0) ||
      (prevCfg.volSteps | 0) !== (nextCfg.volSteps | 0) ||
      Boolean(prevCfg.volUseCascade2) !== Boolean(nextCfg.volUseCascade2) ||
      Boolean(prevCfg.bilateralUpsample) !== Boolean(nextCfg.bilateralUpsample) ||
      Boolean(prevCfg.aerialPerspective) !== Boolean(nextCfg.aerialPerspective) ||
      (((prevCfg.valleyFogStrength || 0) > 0.001) !== ((nextCfg.valleyFogStrength || 0) > 0.001)) ||
      (((prevCfg.flareStrength || 0) > 0.001) !== ((nextCfg.flareStrength || 0) > 0.001)) ||
      ((prevCfg.contactShadowSteps | 0) !== (nextCfg.contactShadowSteps | 0)) ||
      ((prevCfg.ssgiTaps | 0) !== (nextCfg.ssgiTaps | 0)) ||
      ((prevCfg.dofTaps | 0) !== (nextCfg.dofTaps | 0)) ||
      (((prevCfg.agxStrength || 0) > 0.001) !== ((nextCfg.agxStrength || 0) > 0.001)) ||
      (Boolean(prevCfg.taa) !== Boolean(nextCfg.taa)) ||
      (((prevCfg.rcasSharpness || 0) > 0.001) !== ((nextCfg.rcasSharpness || 0) > 0.001));

    this.quality = next;
    this.ultraMode = next === 'ultra';
    this.ssaoStrength = nextCfg.aoStrength;

    if (this._uUltraMode) this._uUltraMode.value = this.ultraMode ? 1.0 : 0.0;
    if (this._uSplitTone) this._uSplitTone.value = nextCfg.splitTone;
    if (this._uGodRayStrength) {
      this._uGodRayStrength.value = this._volActive
        ? (nextCfg.godRayStrength || 0.0)
        : (nextCfg.godRayFallbackStrength ?? nextCfg.godRayStrength ?? 0.0);
    }
    if (this._uVolStrength) this._uVolStrength.value = nextCfg.volStrength || 0.0;
    if (this._uVolMaxDist) this._uVolMaxDist.value = nextCfg.volMaxDist || 65.0;
    if (this._uValleyFogStrength) this._uValleyFogStrength.value = nextCfg.valleyFogStrength || 0.0;
    if (this._uFlareStrength) this._uFlareStrength.value = nextCfg.flareStrength || 0.0;
    if (this._uContactShadowStrength) this._uContactShadowStrength.value = nextCfg.contactShadowStrength || 0.0;
    if (this._uSsgiStrength) this._uSsgiStrength.value = nextCfg.ssgiStrength || 0.0;
    if (this._uSsgiRadius) this._uSsgiRadius.value = nextCfg.ssgiRadius || 0.055;
    if (this._uSsgiMaxDist) this._uSsgiMaxDist.value = nextCfg.ssgiMaxDist || 38.0;
    if (this._uAgxStrength) this._uAgxStrength.value = nextCfg.agxStrength || 0.0;
    if (this._uRcasSharpness) this._uRcasSharpness.value = nextCfg.rcasSharpness || 0.0;
    if (this._uAoStrength) {
      this._uAoStrength.value = (this.ssaoEnabled && nextCfg.gtao) ? nextCfg.aoStrength : 0.0;
    }
    if (this._bloomNode?.strength) {
      this._bloomNode.strength.value = nextCfg.bloomStrength;
    }
    if (this._bloomNode?.radius) {
      this._bloomNode.radius.value = nextCfg.bloomRadius;
    }
    if (this._bloomNode?.threshold) {
      this._bloomNode.threshold.value = nextCfg.bloomThreshold;
    }
    if (this._aoPass && nextCfg.gtao) {
      if (this._aoPass.samples) this._aoPass.samples.value = nextCfg.aoSamples;
      if (this._aoPass.radius) this._aoPass.radius.value = nextCfg.aoRadius;
      if (this._aoPass.thickness) this._aoPass.thickness.value = nextCfg.aoThickness;
      if (this._aoPass.scale) this._aoPass.scale.value = nextCfg.aoGain;
    }
    if (topologyChanged && this._ready) {
      this._needsRebuild = true;
    }
  }

  setEnabled(v) {
    this.enabled = Boolean(v);
  }

  isEnabled() {
    const qCfg = QUALITY_CONFIGS[this.quality] || QUALITY_CONFIGS.high;
    return this.enabled && qCfg.active && !this._initFailed;
  }

  setSsaoEnabled(v) {
    const next = Boolean(v);
    if (this.ssaoEnabled !== next) {
      this.ssaoEnabled = next;
      const qCfg = QUALITY_CONFIGS[this.quality] || QUALITY_CONFIGS.high;
      if (this._uAoStrength) {
        this._uAoStrength.value = (this.ssaoEnabled && qCfg.gtao) ? qCfg.aoStrength : 0.0;
      }
      if (next && qCfg.gtao && !this._gtaoActive && !this._mrtFailed && this._ready) {
        this._needsRebuild = true;
      }
    }
  }

  setSsaoStrength(v) {
    this.ssaoStrength = clampNumber(v, 0, 1.2);
    if (this._uAoStrength && this.ssaoEnabled) {
      this._uAoStrength.value = this.ssaoStrength;
    }
  }

  setHazeStrength(v) {
    this.hazeStrength = Number(v) || 0;
    if (this._uHazeStrength) this._uHazeStrength.value = this.hazeStrength;
  }

  getSsaoStats() {
    return {
      enabled: this.ssaoEnabled && this._gtaoActive,
      gtaoActive: this._gtaoActive,
      mrtFailed: this._mrtFailed,
      quality: this.quality,
      strength: this.ssaoStrength,
      backend: this.rendererCtx?.backendId || 'webgpu',
      tslPipelineReady: this._ready,
    };
  }

  setUltraMode(enabled) {
    this.ultraMode = Boolean(enabled);
    if (this.ultraMode && this.quality !== 'ultra') {
      this.setQuality('ultra');
    } else if (!this.ultraMode && this.quality === 'ultra') {
      this.setQuality('high');
    }
  }

  setUltraSceneParams(params) {
    if (!params || typeof params !== 'object') return;
    if (typeof params.sunScreenX === 'number' && typeof params.sunScreenY === 'number' &&
        Number.isFinite(params.sunScreenX) && Number.isFinite(params.sunScreenY)) {
      const u = params.sunScreenX;
      const v = this.rendererCtx?.isNodeRenderer ? (1.0 - params.sunScreenY) : params.sunScreenY;
      this._sunScreenPosVal[0] = u;
      this._sunScreenPosVal[1] = v;
      if (this._uSunScreenPos?.value?.set) {
        this._uSunScreenPos.value.set(u, v);
      }
    }
    if (typeof params.sunVisible === 'number' && Number.isFinite(params.sunVisible)) {
      const vis = clampNumber(params.sunVisible, 0, 1);
      this._sunVisibilityVal = vis;
      if (this._uSunVisibility) this._uSunVisibility.value = vis;
    }
    if (params.sunColor && typeof params.sunColor.r === 'number') {
      this._sunColorVal[0] = clampNumber(params.sunColor.r * 1.04, 0.5, 1.3);
      this._sunColorVal[1] = clampNumber(params.sunColor.g * 0.96, 0.4, 1.2);
      this._sunColorVal[2] = clampNumber(params.sunColor.b * 0.80, 0.25, 1.1);
      if (this._uSunColor?.value?.set) {
        this._uSunColor.value.set(this._sunColorVal[0], this._sunColorVal[1], this._sunColorVal[2]);
      }
    }
    if (params.sunDirWorld && typeof params.sunDirWorld.x === 'number') {
      this._sunDirWorldVec.set(params.sunDirWorld.x, params.sunDirWorld.y, params.sunDirWorld.z).normalize();
    }
    if (typeof params.time === 'number' && Number.isFinite(params.time)) {
      this._timeVal = params.time;
      if (this._uTime) this._uTime.value = params.time;
    }
    if (typeof params.dofStrength === 'number' && Number.isFinite(params.dofStrength)) {
      this._dofStrengthVal = clampNumber(params.dofStrength, 0, 1);
    }
    if (typeof params.dofFocusDist === 'number' && Number.isFinite(params.dofFocusDist)) {
      this._dofFocusDistVal = clampNumber(params.dofFocusDist, 0.8, 120.0);
      if (this._uDofFocusDist) this._uDofFocusDist.value = this._dofFocusDistVal;
    }
    if (typeof params.dofFocusRange === 'number' && Number.isFinite(params.dofFocusRange)) {
      this._dofFocusRangeVal = clampNumber(params.dofFocusRange, 0.5, 60.0);
      if (this._uDofFocusRange) this._uDofFocusRange.value = this._dofFocusRangeVal;
    }
    if (typeof params.canopyShade === 'number' && Number.isFinite(params.canopyShade)) {
      this._canopyShadeVal = clampNumber(params.canopyShade, 0, 1);
    }
  }

  setSplitTone(shadowOrStrength, highlightTint) {
    if (Array.isArray(shadowOrStrength) && shadowOrStrength.length >= 3) {
      this._shadowTintVal = [
        clampNumber(shadowOrStrength[0], 0.5, 1.5),
        clampNumber(shadowOrStrength[1], 0.5, 1.5),
        clampNumber(shadowOrStrength[2], 0.5, 1.5),
      ];
      if (this._uShadowTint?.value?.set) {
        this._uShadowTint.value.set(this._shadowTintVal[0], this._shadowTintVal[1], this._shadowTintVal[2]);
      }
      if (Array.isArray(highlightTint) && highlightTint.length >= 3) {
        this._highlightTintVal = [
          clampNumber(highlightTint[0], 0.5, 1.5),
          clampNumber(highlightTint[1], 0.5, 1.5),
          clampNumber(highlightTint[2], 0.5, 1.5),
        ];
        if (this._uHighlightTint?.value?.set) {
          this._uHighlightTint.value.set(this._highlightTintVal[0], this._highlightTintVal[1], this._highlightTintVal[2]);
        }
      }
      return;
    }
    if (typeof shadowOrStrength === 'number' && Number.isFinite(shadowOrStrength)) {
      if (this._uSplitTone) this._uSplitTone.value = clampNumber(shadowOrStrength, 0, 1);
    }
  }

  triggerLandingPulse(intensity = 0.6) {
    this._landingPulse = Math.max(this._landingPulse, clampNumber(intensity, 0, 1.2));
  }

  resize(width, height, dpr = 1) {
    if (this._volRtt && width > 0 && height > 0) {
      const scale = QUALITY_CONFIGS[this.quality]?.volScale || 0.5;
      const w = Math.max(1, Math.round(width * dpr * scale));
      const h = Math.max(1, Math.round(height * dpr * scale));
      this._volRtt.setSize(w, h);
    }
    if (this._ssgiRtt && width > 0 && height > 0) {
      const scale = QUALITY_CONFIGS[this.quality]?.ssgiScale || 0.5;
      const w = Math.max(1, Math.round(width * dpr * scale));
      const h = Math.max(1, Math.round(height * dpr * scale));
      this._ssgiRtt.setSize(w, h);
    }
    if (this._taaActive && width > 0 && height > 0) {
      const w = Math.max(1, Math.round(width * dpr));
      const h = Math.max(1, Math.round(height * dpr));
      this._taaRenderW = w;
      this._taaRenderH = h;
      this._taaCurrRtt?.setSize?.(w, h);
      this._taaRtA?.setSize?.(w, h);
      this._taaRtB?.setSize?.(w, h);
      this._taaHistoryValid = false;
    }
  }

  setSize(width, height, dpr = 1) {
    this.resize(width, height, dpr);
  }

  reset() {
    this._landingPulse = 0;
    if (this._uLandingPulse) this._uLandingPulse.value = 0;
    this._taaHistoryValid = false;
    this._taaFrameIndex = 0;
  }

  handleContextRestored() {
    this.reset();
    this._needsRebuild = true;
  }

  render(scene, camera, postParams = {}) {
    const qCfg = QUALITY_CONFIGS[this.quality] || QUALITY_CONFIGS.high;
    if (!this.enabled || !qCfg.active || this._initFailed) {
      this.renderer.render(scene, camera);
      return;
    }

    const speedKmh = Number(postParams?.speedKmh) || 0;
    const speedNorm = clampNumber((speedKmh - 20) / 70, 0, 1);
    const stepDt = clampNumber(postParams?.dt || 0.016, 0.001, 0.1);
    const impactIn = Math.max(Number(postParams?.impactPulse) || 0, Number(postParams?.landingPulse) || 0);
    if (impactIn > 0.01) {
      this._landingPulse = Math.max(this._landingPulse, clampNumber(impactIn, 0, 1.2));
    }

    if (this._landingPulse > 0.001) {
      this._landingPulse = Math.max(0, this._landingPulse - stepDt * 3.4);
    } else {
      this._landingPulse = 0;
    }

    // Sync camera world/projection matrices & CSM cascade matrices (zero allocations)
    camera.updateMatrixWorld();
    this._projMat.copy(camera.projectionMatrix);
    this._invProjMat.copy(camera.projectionMatrixInverse);
    this._camWorldMat.copy(camera.matrixWorld);
    this._sunDirViewVec.copy(this._sunDirWorldVec).transformDirection(camera.matrixWorldInverse).normalize();
    this._camPosVec.setFromMatrixPosition(camera.matrixWorld);
    this._refElevationVal = this._camPosVec.y;
    if (this._uRefElevation) this._uRefElevation.value = this._refElevationVal;

    const csmLights = this._csmShadow?.lights;
    if (csmLights && csmLights.length >= 2) {
      if (csmLights[0]?.shadow?.matrix) this._cascadeMat0.copy(csmLights[0].shadow.matrix);
      if (csmLights[1]?.shadow?.matrix) this._cascadeMat1.copy(csmLights[1].shadow.matrix);
      if (csmLights[2]?.shadow?.matrix) this._cascadeMat2.copy(csmLights[2].shadow.matrix);

      // Frame-0 CSM warm-up: render 1 direct frame to allocate CSM depthTextures before building MRT/PostProcessing
      if ((qCfg.volSteps | 0) > 0 && !this._volFailed) {
        const tex0 = csmLights[0]?.shadow?.map?.depthTexture || null;
        const tex1 = csmLights[1]?.shadow?.map?.depthTexture || null;
        const tex2 = (qCfg.volUseCascade2 ? csmLights[2]?.shadow?.map?.depthTexture : null) || null;
        if (!tex0 || !tex1 || (qCfg.volUseCascade2 && !tex2)) {
          if (!this._ready) {
            this.renderer.render(scene, camera);
            return;
          }
        } else {
          const needVolBind = !this._volActive ||
            tex0 !== this._volBoundTex0 ||
            tex1 !== this._volBoundTex1 ||
            (qCfg.volUseCascade2 && tex2 && tex2 !== this._volBoundTex2);
          if (needVolBind) {
            this._needsRebuild = true;
          }
        }
      }
    }

    if (this._addonsLoaded) {
      if (!this._ready || this._needsRebuild || this._boundScene !== scene || this._boundCamera !== camera) {
        this._buildPipeline(scene, camera);
      }
    }

    if (this._uVignette) {
      this._uVignette.value = 0.15 + speedNorm * 0.19;
    }
    if (this._uCaStrength) {
      const caSpeedNorm = smoothstepNumber(52, 95, speedKmh);
      this._uCaStrength.value = qCfg.caBase + caSpeedNorm * (qCfg.caSpeedScale || 0);
    }
    if (this._uLandingPulse) {
      this._uLandingPulse.value = this._landingPulse;
    }
    // v56 Zero-stall Asymmetric Auto-Exposure (0.6s bright adapt, 1.8s dark adapt)
    if (this._uExposureBoost) {
      camera.getWorldDirection(this._camFwdTmp);
      const pitchUp = clampNumber(this._camFwdTmp.y, -0.6, 0.7);
      const sunGlare = this._sunVisibilityVal * 0.14;
      const skyBias = Math.max(0, pitchUp) * 0.09;
      const shadeLift = this._canopyShadeVal * 0.14 + Math.max(0, -pitchUp) * 0.06;
      const targetExp = clampNumber(1.0 - sunGlare - skyBias + shadeLift, 0.84, 1.22);
      const tau = targetExp < this._adaptedExposure ? 0.6 : 1.8;
      const alpha = 1.0 - Math.exp(-stepDt / tau);
      this._adaptedExposure += (targetExp - this._adaptedExposure) * alpha;
      this._uExposureBoost.value = this._adaptedExposure;
    }
    if (this._uDofStrength) {
      const landingDof = Math.min(0.22, this._landingPulse * 0.22);
      this._uDofStrength.value = Math.max(this._dofStrengthVal, landingDof);
    }

    if (this._ready && this._pipeline && !this._initFailed) {
      try {
        if (this._taaActive && this._taaResolvePipeline && this._taaRtA && this._taaRtB) {
          // Compute unjittered ViewProjection matrix for accurate next-frame temporal reprojection
          this._currViewProjMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
          const camJumpSq = this._prevCamPosVec.distanceToSquared(this._camPosVec);
          const doReset = !this._taaHistoryValid || camJumpSq > 36.0;
          if (this._uTaaReset) this._uTaaReset.value = doReset ? 1.0 : 0.0;

          const bufW = Math.max(1, this._taaRenderW || this.renderer.domElement.width || 1280);
          const bufH = Math.max(1, this._taaRenderH || this.renderer.domElement.height || 720);
          const jitter = HALTON_8[this._taaFrameIndex & 7];
          const jx = (jitter[0] * 2.0) / bufW;
          const jy = (jitter[1] * 2.0) / bufH;

          const origE8 = camera.projectionMatrix.elements[8];
          const origE9 = camera.projectionMatrix.elements[9];

          const readRT = this._taaPing === 0 ? this._taaRtA : this._taaRtB;
          const writeRT = this._taaPing === 0 ? this._taaRtB : this._taaRtA;
          this._uTaaHistoryTex.value = readRT.texture;
          this._uTaaOutputTex.value = writeRT.texture;

          try {
            camera.projectionMatrix.elements[8] = origE8 + jx;
            camera.projectionMatrix.elements[9] = origE9 + jy;
            camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
            this._projMat.copy(camera.projectionMatrix);
            this._invProjMat.copy(camera.projectionMatrixInverse);

            this.renderer.setRenderTarget(writeRT);
            this._taaResolvePipeline.render();
          } finally {
            this.renderer.setRenderTarget(null);
            camera.projectionMatrix.elements[8] = origE8;
            camera.projectionMatrix.elements[9] = origE9;
            camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
            this._projMat.copy(camera.projectionMatrix);
            this._invProjMat.copy(camera.projectionMatrixInverse);
          }

          this._pipeline.render();

          this._prevViewProjMat.copy(this._currViewProjMat);
          this._prevCamPosVec.copy(this._camPosVec);
          this._taaHistoryValid = true;
          this._taaPing = 1 - this._taaPing;
          this._taaFrameIndex = (this._taaFrameIndex + 1) & 7;
          return;
        }
        this._pipeline.render();
        return;
      } catch (err) {
        if (this._taaActive && !this._taaFailed) {
          console.warn('[TSLPostProcessPipeline] v57 TAA render error, rebuilding without TAA:', err?.message || err);
          this._taaFailed = true;
          this.renderer.setRenderTarget(null);
          this._buildPipeline(scene, camera);
          if (this._ready && this._pipeline) {
            try {
              this._pipeline.render();
              return;
            } catch (_) {}
          }
        }
        if (this._volActive && !this._volFailed) {
          console.warn('[TSLPostProcessPipeline] 3D CSM volumetric render error, falling back to 2D god rays:', err?.message || err);
          this._volFailed = true;
          this._buildPipeline(scene, camera);
          if (this._ready && this._pipeline) {
            try {
              this._pipeline.render();
              return;
            } catch (_) {}
          }
        }
        if (this._gtaoActive && !this._mrtFailed) {
          console.warn('[TSLPostProcessPipeline] MRT render error, rebuilding without GTAO:', err?.message || err);
          this._mrtFailed = true;
          this._buildPipeline(scene, camera);
          if (this._ready && this._pipeline) {
            try {
              this._pipeline.render();
              return;
            } catch (_) {}
          }
        }
        console.warn('[TSLPostProcessPipeline] Render error, falling back to direct render:', err?.message || err);
        this._initFailed = true;
      }
    }
    this.renderer.render(scene, camera);
  }

  dispose() {
    this._disposePipelineOnly();
  }
}

function clampNumber(v, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}

function smoothstepNumber(edge0, edge1, x) {
  const t = clampNumber((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
