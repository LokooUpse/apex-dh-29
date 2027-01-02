// ═══════════════════════════════════════════════════════════════════════════════
// APEX DH-29 // TSLPostProcessPipeline (v51) — Native WebGPU + WebGL2 Node Post-FX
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
    godRayTaps: 8,
    godRayStrength: 0.32,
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
    godRayStrength: 0.42,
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
    godRayStrength: 0.52,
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
    this._pipeline = null;
    this._scenePass = null;
    this._aoPass = null;
    this._bloomNode = null;
    this._gtaoActive = false;
    this._ready = false;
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
        pass, uniform, screenUV, vec2, vec3, vec4, float, int,
        length, smoothstep, mix, clamp, dot, max, fract, sin, cos, atan,
        Loop, mrt, output, normalView, perspectiveDepthToViewZ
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

      this._uSunScreenPos = uSunScreenPos;
      this._uSunVisibility = uSunVisibility;
      this._uSunColor = uSunColor;
      this._uGodRayStrength = uGodRayStrength;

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

      if (wantGtao) {
        try {
          scenePass.setMRT(mrt({ output, normal: normalView }));
          const scenePassDepth = scenePass.getTextureNode('depth');
          const scenePassNormal = scenePass.getTextureNode('normal');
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
          // Rebuild clean non-MRT scenePass
          const cleanPass = pass(scene, camera);
          this._scenePass = cleanPass;
          colorNode = cleanPass.getTextureNode('output');
        }
      }

      // v53 Screen-space TSL Golden-Hour God Rays (8 taps medium, 10 high, 12 ultra; off on low)
      const scenePassTex = this._scenePass.getTextureNode('output');
      const rayTaps = qCfg.godRayTaps | 0;
      if (rayTaps > 0 && typeof Loop === 'function' && typeof int === 'function') {
        const toSun = uSunScreenPos.sub(screenUV);
        const rayDist = length(toSun);
        const stepScale = float(0.86).div(float(rayTaps));
        const deltaUV = toSun.mul(stepScale);

        const jitter = fract(
          sin(dot(screenUV.mul(vec2(129.898, 782.233)), vec2(12.9898, 78.233)))
            .mul(43758.5453)
        );
        const sampleUV = screenUV.add(deltaUV.mul(jitter)).toVar();
        const shaftAccum = float(0.0).toVar();
        const decay = float(1.0).toVar();

        Loop({ start: int(0), end: int(rayTaps), type: 'int', condition: '<' }, () => {
          const clampedUV = clamp(sampleUV, vec2(0.002, 0.002), vec2(0.998, 0.998));
          const tapRGB = scenePassTex.sample(clampedUV).rgb;
          const tapLuma = dot(tapRGB, vec3(0.2126, 0.7152, 0.0722));
          const brightMask = smoothstep(0.58, 1.25, tapLuma);
          const tapGain = clamp(tapLuma.sub(0.54), 0.0, 1.30).mul(brightMask);
          shaftAccum.addAssign(tapGain.mul(decay));
          decay.mulAssign(0.895);
          sampleUV.addAssign(deltaUV);
        });

        // Radial crepuscular shaft modulation (integer harmonics -> zero +/-PI seam)
        const rayAngle = atan(toSun.y, toSun.x.add(1e-5));
        const streakA = cos(rayAngle.mul(9.0).add(0.4)).mul(0.5).add(0.5);
        const streakB = cos(rayAngle.mul(17.0).sub(1.1)).mul(0.5).add(0.5);
        const streakC = cos(rayAngle.mul(27.0).add(2.0)).mul(0.5).add(0.5);
        const shaftPattern = float(0.68).add(
          streakA.mul(0.18).add(streakB.mul(0.10)).add(streakC.mul(0.06))
        );

        const radialFade = float(1.0).sub(smoothstep(0.04, 1.28, rayDist));
        const sunFaceFade = smoothstep(0.0, 0.92, clamp(uSunVisibility, 0.0, 1.0));
        const shaftRaw = shaftAccum.div(float(rayTaps)).mul(radialFade).mul(shaftPattern);
        const shaftSoft = shaftRaw.div(shaftRaw.add(0.42)).mul(1.38);

        // Warm golden-hour core-to-tail tint + highlight clip protection
        const warmthMix = smoothstep(0.08, 0.92, rayDist);
        const shaftTint = mix(vec3(1.08, 0.88, 0.58), vec3(1.0, 0.72, 0.44), warmthMix);
        const baseLuma = dot(colorNode.rgb, vec3(0.2126, 0.7152, 0.0722));
        const highlightDamp = float(1.0).sub(smoothstep(0.72, 1.38, baseLuma).mul(0.65));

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

      // Golden-hour alpine split-tone + speed/impact vignette
      const rgb = colorNode.rgb.mul(uExposureBoost);
      const luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
      const shadowMask = float(1.0).sub(smoothstep(0.05, 0.48, luma));
      const highlightMask = smoothstep(0.42, 0.95, luma);

      const coolShadowTint = rgb.mul(uShadowTint);
      const warmHighTint = rgb.mul(uHighlightTint);
      let graded = mix(rgb, coolShadowTint, shadowMask.mul(uSplitTone).mul(0.50));
      graded = mix(graded, warmHighTint, highlightMask.mul(uSplitTone).mul(0.55));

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
      (prevCfg.godRayTaps | 0) !== (nextCfg.godRayTaps | 0);

    this.quality = next;
    this.ultraMode = next === 'ultra';
    this.ssaoStrength = nextCfg.aoStrength;

    if (this._uUltraMode) this._uUltraMode.value = this.ultraMode ? 1.0 : 0.0;
    if (this._uSplitTone) this._uSplitTone.value = nextCfg.splitTone;
    if (this._uGodRayStrength) this._uGodRayStrength.value = nextCfg.godRayStrength || 0.0;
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

  resize(_width, _height, _dpr) {
    // WebGPURenderer PostProcessing tracks renderer size automatically
  }

  setSize(_width, _height, _dpr) {
    // Alias for Legacy PostProcessPipeline compatibility
  }

  reset() {
    this._landingPulse = 0;
    if (this._uLandingPulse) this._uLandingPulse.value = 0;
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

    if (this._ready && this._pipeline && !this._initFailed) {
      try {
        this._pipeline.render();
        return;
      } catch (err) {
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
