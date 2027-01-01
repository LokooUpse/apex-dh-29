/**
 * SpeedOpticalShaderVFX.js (v3 — Pure WebGL Real-Pixel Optical Speed & Bottom-Out)
 * 100% offline, standalone Three.js ES module.
 *
 * ZERO anime speed lines, ZERO 2D drawn sticks, ZERO fake circles or overlays.
 * Every visual cue is physically derived from real helmet-cam / GoPro optics
 * applied directly to the rendered 3D scene framebuffer:
 *   1. 14-tap blue-noise-jittered radial camera-shutter motion blur on actual 3D pixels
 *      (razor-sharp elliptical center sightline, silky directional blur on peripheral trees/dirt/rocks)
 *   2. Real per-pixel radial optical lens chromatic aberration (R outward / B inward, r^2.4 falloff)
 *   3. Suspension bottom-out vertical shutter-jolt blur (real 4G camera-jar vertical smear)
 *      + natural cos^4 optical lens vignetting & subtle G-force peripheral compression
 *   4. Continuous camera rig physics: dynamic high-speed FOV stretch (+12 deg),
 *      aerodynamic micro-buffet, and damped asymmetric bottom-out drop/rebound
 */

export const SPEED_OPTICAL_VERTEX_GLSL = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const SPEED_OPTICAL_FRAGMENT_GLSL = /* glsl */ `
precision highp float;

uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform vec2 uFocusCenter;      // Trail vanishing point, e.g. (0.50, 0.56) in GL UV (y=0 bottom)
uniform float uRadialBlur;      // 0..1 high-speed radial shutter smear
uniform float uVerticalJolt;    // 0..1 suspension bottom-out vertical camera-jar blur
uniform float uChroma;          // 0..1 real lens-edge RGB chromatic dispersion
uniform float uVignette;        // 0..1 natural GoPro / goggle peripheral optical falloff
uniform float uShockDark;       // 0..1 momentary G-force edge compression on heavy landing
uniform float uTime;

varying vec2 vUv;

// Interleaved gradient noise (Jorge Jimenez) — eliminates sample banding across 14 taps
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / max(uResolution.y, 1.0);

  // Aspect-corrected vector from trail vanishing point
  vec2 delta = uv - uFocusCenter;
  vec2 deltaAspect = vec2(delta.x * aspect, delta.y);
  float dist = length(deltaAspect);

  // Elliptical sharp center sightline (wider horizontally so trail & berms stay razor-sharp)
  vec2 ellip = vec2(delta.x * 1.05, delta.y * 1.32);
  float ellipDist = length(ellip);
  float blurMask = smoothstep(0.24, 0.78, ellipDist);
  float blurMaskSq = blurMask * blurMask;

  // Lower-periphery ground-rush boost (ground flies past closer to the lens than the distant sky)
  float lowerBoost = mix(1.0, 1.38, smoothstep(0.55, 0.0, uv.y));

  // Total radial blur reach in UV space (subtle & photographic, never muddy)
  float radialReach = uRadialBlur * 0.042 * blurMaskSq * lowerBoost;
  // Vertical shutter-jar blur during heavy suspension bottom-out
  float vertReach = uVerticalJolt * 0.016 * (0.35 + 0.65 * blurMask);

  // Radial optical flow direction (outward from vanishing point)
  vec2 radDir = delta / max(length(delta), 1e-4);

  // Per-pixel jitter so 14 taps produce silky photographic shutter blur
  float jitter = ign(gl_FragCoord.xy + fract(uTime * 17.3) * 64.0) - 0.5;

  // Real per-pixel RGB chromatic aberration along lens radius (r^2.4 glass physics)
  float chromaMask = pow(clamp(ellipDist * 1.35, 0.0, 1.0), 2.4);
  vec2 chromaOff = radDir * (uChroma * 0.0046 * chromaMask);

  vec3 accum = vec3(0.0);
  float totalWeight = 0.0;

  if (radialReach > 0.0003 || vertReach > 0.0002) {
    const int SAMPLES = 14;
    for (int i = 0; i < SAMPLES; i++) {
      // Sample along trailing shutter arc (inward -> current pixel)
      float fi = (float(i) + 0.5 + jitter) / float(SAMPLES);
      // Slight center-weighted shutter profile (heavier at current frame, softer trailing tail)
      float w = mix(1.35, 0.45, fi);

      vec2 radialStep = -delta * (radialReach * fi * 2.1);
      // Bidirectional vertical camera-jar smear during bottom-out impact
      vec2 vertStep = vec2(0.0, (fi - 0.5) * 2.0 * vertReach);
      vec2 sampleUv = clamp(uv + radialStep + vertStep, vec2(0.001), vec2(0.999));

      if (uChroma > 0.01 && chromaMask > 0.02) {
        float r = texture2D(tDiffuse, clamp(sampleUv + chromaOff, vec2(0.001), vec2(0.999))).r;
        float g = texture2D(tDiffuse, sampleUv).g;
        float b = texture2D(tDiffuse, clamp(sampleUv - chromaOff, vec2(0.001), vec2(0.999))).b;
        accum += vec3(r, g, b) * w;
      } else {
        accum += texture2D(tDiffuse, sampleUv).rgb * w;
      }
      totalWeight += w;
    }
    accum /= max(totalWeight, 1e-4);
  } else if (uChroma > 0.01 && chromaMask > 0.02) {
    accum.r = texture2D(tDiffuse, clamp(uv + chromaOff, vec2(0.001), vec2(0.999))).r;
    accum.g = texture2D(tDiffuse, uv).g;
    accum.b = texture2D(tDiffuse, clamp(uv - chromaOff, vec2(0.001), vec2(0.999))).b;
  } else {
    accum = texture2D(tDiffuse, uv).rgb;
  }

  // Subtle photographic micro-contrast boost in sharp center during high speed
  // (helps the sunlit trail pop against blurred peripheral foliage)
  float centerClarity = (1.0 - blurMask) * uRadialBlur * 0.045;
  accum = mix(accum, accum * accum * (3.0 - 2.0 * accum), centerClarity);

  // Natural optical lens cos^4 peripheral vignetting + G-force bottom-out edge compression
  float vigR = length((uv - vec2(0.5, 0.5)) * vec2(1.28, 1.15));
  float vigBase = smoothstep(0.46, 1.08, vigR);
  float vigAmount = clamp(uVignette * 0.24 + uShockDark * 0.20, 0.0, 0.48);
  // Warm dark-alpine charcoal tint rather than pure flat black
  vec3 vigTint = mix(vec3(0.03, 0.04, 0.055), vec3(0.07, 0.045, 0.03), uShockDark);
  accum = mix(accum, vigTint, vigBase * vigAmount);

  // Ultra-fine camera sensor micro-grain (subtle, breaks up gradient banding at dark edges)
  float grain = (ign(gl_FragCoord.xy + fract(uTime * 31.7) * 100.0) - 0.5) * (0.012 + uShockDark * 0.015);
  accum = clamp(accum + grain, 0.0, 1.0);

  gl_FragColor = vec4(accum, 1.0);
}
`;

function clamp(x, min, max) {
  return x < min ? min : x > max ? max : x;
}

function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/**
 * Creates the pure WebGL optical speed & suspension bottom-out VFX controller.
 *
 * @param {object} THREE - Three.js namespace
 * @param {object} [options]
 * @param {string} [options.quality='high'] 'low' | 'medium' | 'high' | 'ultra'
 */
export function createSpeedOpticalShaderVFX(THREE, options = {}) {
  let quality = options.quality || 'high';
  let time = 0;
  let smoothSpeed = 0;
  let smoothRadial = 0;

  // Bottom-out suspension shock spring state
  let impactTime = 999;
  let impactPeak = 0;
  let impactSign = 1;

  // Fullscreen quad shader pass (standalone or inspectable uniforms)
  const uniforms = {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uFocusCenter: { value: new THREE.Vector2(0.5, 0.56) }, // GL UV: y=0 bottom, y=1 top -> slightly above center
    uRadialBlur: { value: 0.0 },
    uVerticalJolt: { value: 0.0 },
    uChroma: { value: 0.0 },
    uVignette: { value: 0.0 },
    uShockDark: { value: 0.0 },
    uTime: { value: 0.0 },
  };

  const material = new THREE.ShaderMaterial({
    vertexShader: SPEED_OPTICAL_VERTEX_GLSL,
    fragmentShader: SPEED_OPTICAL_FRAGMENT_GLSL,
    uniforms,
    depthTest: false,
    depthWrite: false,
  });

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo, material);
  quadMesh.frustumCulled = false;

  const fsScene = new THREE.Scene();
  fsScene.add(quadMesh);
  const fsCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // Reusable zero-GC output object
  const rigOut = {
    fovKick: 0,
    shakeX: 0,
    shakeY: 0,
    shakeRoll: 0,
    radialBlur: 0,
    verticalJolt: 0,
    chroma: 0,
    vignette: 0,
    shockDark: 0,
  };

  function triggerImpact(intensity = 0.9) {
    const p = clamp(Number.isFinite(intensity) ? intensity : 0.9, 0.15, 1.35);
    impactPeak = Math.max(impactPeak * 0.4, p);
    impactTime = 0;
    impactSign = Math.sin(time * 23.17) >= 0 ? 1 : -1;
  }

  function update(dt, state = {}) {
    const safeDt = clamp(dt > 0 ? dt : 0.016, 0.001, 0.05);
    time += safeDt;
    impactTime += safeDt;

    const speedKmh = Number.isFinite(state.speedKmh) ? state.speedKmh : 0;
    const isFpv = state.isFpv !== undefined ? Boolean(state.isFpv) : true;
    const steer = Number.isFinite(state.steer) ? clamp(state.steer, -1, 1) : 0;

    // Smooth speed response so shader never jitters
    const alpha = 1 - Math.exp(-9.0 * safeDt);
    smoothSpeed += (speedKmh - smoothSpeed) * alpha;

    const speedNorm = smoothstep(46, 88, smoothSpeed);
    const qualityGain = quality === 'low' ? 0.55 : quality === 'medium' ? 0.8 : 1.0;
    const fpvGain = isFpv ? 1.08 : 0.85;

    // Damped asymmetric bottom-out impact envelope (~340ms total)
    let shockEnv = 0;
    let joltBlur = 0;
    let impactDropY = 0;
    let impactRoll = 0;
    let impactFov = 0;

    if (impactTime < 0.42 && impactPeak > 0.01) {
      const t = impactTime;
      // Fast compression hit (0..45ms) + smooth exponential rebound decay
      const attack = smoothstep(0.0, 0.028, t);
      const decay = Math.exp(-7.8 * t);
      shockEnv = attack * decay * impactPeak;

      // Vertical shutter-jar blur peaks sharply during first 120ms of compression
      joltBlur = attack * Math.exp(-13.5 * t) * impactPeak;

      // Asymmetric camera vertical drop & damped fork rebound
      const dropPhase = Math.exp(-9.5 * t) * Math.sin(t * 24.0);
      impactDropY = (-0.068 * Math.exp(-14.0 * t) + 0.028 * dropPhase) * impactPeak;
      impactRoll = impactSign * 0.028 * Math.exp(-10.0 * t) * Math.cos(t * 18.0) * impactPeak;
      impactFov = -2.4 * Math.exp(-12.0 * t) * impactPeak;
    } else {
      impactPeak = 0;
    }

    // Continuous aerodynamic helmet/handlebar micro-buffet above 50 km/h
    const buffetAmp = speedNorm * speedNorm * (isFpv ? 1.0 : 0.55);
    const shakeX =
      (Math.sin(time * 31.4) * 0.6 + Math.sin(time * 47.9) * 0.4) * 0.0055 * buffetAmp;
    const shakeY =
      (Math.cos(time * 27.2) * 0.65 + Math.sin(time * 53.1) * 0.35) * 0.0065 * buffetAmp +
      impactDropY;
    const shakeRoll =
      Math.sin(time * 19.8) * 0.0045 * buffetAmp + impactRoll;

    // Real dynamic FOV stretch (up to +12.5 deg at 88 km/h)
    const fovKick = speedNorm * (isFpv ? 12.5 : 9.0) + impactFov;

    // Shader uniforms
    const targetRadial = clamp01((speedNorm * 0.92 + shockEnv * 0.38) * qualityGain * fpvGain);
    smoothRadial += (targetRadial - smoothRadial) * (1 - Math.exp(-12.0 * safeDt));

    const chroma = clamp01(
      (smoothstep(60, 92, smoothSpeed) * 0.55 + shockEnv * 0.85) * qualityGain * fpvGain
    );
    const vignette = clamp01((smoothstep(50, 90, smoothSpeed) * 0.78) * fpvGain);
    const shockDark = clamp01(shockEnv * 0.92);
    const verticalJolt = clamp01(joltBlur * 1.15 * qualityGain);

    // Subtle vanishing-point shift into turns so radial blur follows where the rider looks
    uniforms.uFocusCenter.value.set(0.5 + steer * 0.055, isFpv ? 0.55 : 0.52);
    uniforms.uRadialBlur.value = smoothRadial;
    uniforms.uVerticalJolt.value = verticalJolt;
    uniforms.uChroma.value = chroma;
    uniforms.uVignette.value = vignette;
    uniforms.uShockDark.value = shockDark;
    uniforms.uTime.value = time;

    rigOut.fovKick = fovKick;
    rigOut.shakeX = shakeX;
    rigOut.shakeY = shakeY;
    rigOut.shakeRoll = shakeRoll;
    rigOut.radialBlur = smoothRadial;
    rigOut.verticalJolt = verticalJolt;
    rigOut.chroma = chroma;
    rigOut.vignette = vignette;
    rigOut.shockDark = shockDark;
    return rigOut;
  }

  function resize(width, height) {
    if (width > 0 && height > 0) {
      uniforms.uResolution.value.set(width, height);
    }
  }

  function renderToScreen(renderer, inputTexture, target = null) {
    uniforms.tDiffuse.value = inputTexture;
    renderer.setRenderTarget(target);
    renderer.render(fsScene, fsCamera);
  }

  function setQuality(q) {
    if (q) quality = q;
  }

  function dispose() {
    quadGeo.dispose();
    material.dispose();
  }

  return {
    uniforms,
    material,
    update,
    triggerImpact,
    resize,
    renderToScreen,
    setQuality,
    dispose,
  };
}
