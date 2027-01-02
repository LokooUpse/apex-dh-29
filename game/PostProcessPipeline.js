/**
 * APEX DH-29 // ROSELINE STAGE v22 — PostProcessPipeline
 * 100% self-contained, zero-dependency WebGL post-processing module.
 * Imports ONLY 'three'. No EffectComposer or external addons.
 *
 * Pipeline (when enabled === true):
 *   Pass 1: Scene -> sceneRT (linear HDR HalfFloatType + DepthTexture, safe UnsignedByteType fallback)
 *   Pass 2: 2-level multi-scale bloom pyramid:
 *           - 1/4-res luminance bright-pass (luma > 0.88) + 5-tap separable Gaussian H/V blur (tight bloom)
 *           - 1/8-res 5-tap separable Gaussian H/V blur (wide soft halation / alpine sun corona)
 *   Pass 3: Fullscreen triangle composite:
 *           - 1-pass FXAA-lite edge anti-aliasing + subtle AMD CAS contrast-adaptive sharpening
 *           - Depth-gated 10-tap jittered radial edge motion blur (34..72 km/h, foreground only)
 *           - Selective 2-level HDR bloom (1/4-res tight + 1/8-res wide corona)
 *           - Procedural sunlit lens dirt / peripheral dust bokeh (roostPulse & impactPulse flare)
 *           - Exact Three.js r187 ACESFilmicToneMapping + split-tone grading + S-curve
 *           - Triangular dither + IEC 61966-2-1 sRGB output encoding
 *
 * Zero-overhead passthrough when enabled === false (direct renderer.render(scene, camera),
 * GPU render targets are lazily allocated when enabled and immediately released when disabled).
 */

import * as THREE from 'three';

const SSAO_MAX_DIST = 58.0;

function detectCoarsePointer() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const BLOOM_EXTRACT_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform vec2 uTexelSize;
  uniform float uThreshold;
  uniform float uKnee;
  varying vec2 vUv;

  vec3 sampleClamped(vec2 uv) {
    vec3 c = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
    // Guard against NaN / Inf / extreme specular spikes while preserving HDR sun corona
    return clamp(max(c, vec3(0.0)), vec3(0.0), vec3(8.0));
  }

  void main() {
    // 4-tap box downsample with Karis weighting to suppress 1-pixel specular fireflies
    vec2 o = uTexelSize;
    vec3 c0 = sampleClamped(vUv + vec2(-o.x, -o.y));
    vec3 c1 = sampleClamped(vUv + vec2( o.x, -o.y));
    vec3 c2 = sampleClamped(vUv + vec2(-o.x,  o.y));
    vec3 c3 = sampleClamped(vUv + vec2( o.x,  o.y));

    const vec3 lumaW = vec3(0.2126, 0.7152, 0.0722);
    float w0 = 1.0 / (1.0 + dot(c0, lumaW));
    float w1 = 1.0 / (1.0 + dot(c1, lumaW));
    float w2 = 1.0 / (1.0 + dot(c2, lumaW));
    float w3 = 1.0 / (1.0 + dot(c3, lumaW));

    vec3 col = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3) / max(w0 + w1 + w2 + w3, 1e-4);
    float luma = dot(col, lumaW);
    float soft = luma - uThreshold + uKnee;
    soft = clamp(soft, 0.0, 2.0 * uKnee);
    soft = (soft * soft) / max(4.0 * uKnee, 1e-4);
    float contrib = max(soft, luma - uThreshold) / max(luma, 1e-4);
    gl_FragColor = vec4(col * clamp(contrib, 0.0, 1.0), 1.0);
  }
`;

// 5-tap Gaussian weights normalized (center + 2 bilateral pairs)
const GAUSS_BLUR_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform vec2 uDirection;
  uniform vec2 uTexelSize;
  varying vec2 vUv;

  void main() {
    vec2 stepUv = uDirection * uTexelSize;
    vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.227027;
    sum += texture2D(tDiffuse, vUv + stepUv * 1.384615).rgb * 0.316216;
    sum += texture2D(tDiffuse, vUv - stepUv * 1.384615).rgb * 0.316216;
    sum += texture2D(tDiffuse, vUv + stepUv * 3.230769).rgb * 0.070270;
    sum += texture2D(tDiffuse, vUv - stepUv * 3.230769).rgb * 0.070270;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

// 8-tap Vogel-disk depth-only SSAO pass (half-resolution);
// upgrades to 16-tap rotated Vogel disk + 6-step SSCS raymarch when uUltraMode > 0.5
const SSAO_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tDepth;
  uniform float uCameraNear;
  uniform float uCameraFar;
  uniform float uDepthCutoff;
  uniform float uRadius;
  uniform float uAspect;
  uniform float uUltraMode;
  uniform vec3 uSunViewDir;
  uniform vec2 uTanHalfFov;
  varying vec2 vUv;

  float linearizeDepth(float depthSample) {
    float zNdc = depthSample * 2.0 - 1.0;
    return (2.0 * uCameraNear * uCameraFar) / max(uCameraFar + uCameraNear - zNdc * (uCameraFar - uCameraNear), 1e-4);
  }

  vec3 reconstructViewPos(vec2 uv, float linearZ) {
    vec2 ndc = uv * 2.0 - 1.0;
    return vec3(ndc.x * uTanHalfFov.x * linearZ, ndc.y * uTanHalfFov.y * linearZ, -linearZ);
  }

  vec2 projectViewToUv(vec3 viewPos) {
    float invZ = 1.0 / max(-viewPos.z, 1e-3);
    vec2 ndc = vec2(
      viewPos.x * invZ / max(uTanHalfFov.x, 1e-4),
      viewPos.y * invZ / max(uTanHalfFov.y, 1e-4)
    );
    return ndc * 0.5 + 0.5;
  }

  void main() {
    float centerDepth = texture2D(tDepth, vUv).x;
    if (centerDepth >= uDepthCutoff) {
      gl_FragColor = vec4(1.0);
      return;
    }

    float centerZ = linearizeDepth(centerDepth);
    if (centerZ > 58.0) {
      gl_FragColor = vec4(1.0);
      return;
    }

    // Interleaved gradient noise rotation per pixel (single sin/cos -> 2x2 rotation matrix)
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float rotAngle = ign * 6.2831853;
    float sRot = sin(rotAngle);
    float cRot = cos(rotAngle);
    mat2 rotMat = mat2(cRot, sRot, -sRot, cRot);
    float uvRadius = clamp(uRadius / max(centerZ, 1.5), 0.002, 0.032);
    float invAspect = 1.0 / max(uAspect, 0.5);

    // Adaptive bias & max range prevent self-occlusion on slopes and foreground halo bleeding
    float bias = 0.06 + centerZ * 0.012;
    float maxRange = 0.85 + centerZ * 0.14;

    float ao = 1.0;
    float distFade = 1.0 - smoothstep(35.0, 58.0, centerZ);

    if (uUltraMode > 0.5) {
      // Ultra: 16-tap rotated Vogel disk kernel for richer AO in ruts/foliage
      float occlusion = 0.0;
      float ultraRadius = uvRadius * 1.12;
      for (int i = 0; i < 16; i++) {
        float fi = float(i);
        float r = sqrt((fi + 0.5) * 0.0625);
        float theta = fi * 2.39996323;
        vec2 disk = vec2(cos(theta), sin(theta)) * r;
        vec2 dir = rotMat * disk;
        vec2 offset = vec2(dir.x * invAspect, dir.y) * ultraRadius;
        vec2 tapUv = clamp(vUv + offset, 0.001, 0.999);

        float sampleDepth = texture2D(tDepth, tapUv).x;
        if (sampleDepth < 0.99995) {
          float sampleZ = linearizeDepth(sampleDepth);
          float diff = centerZ - sampleZ;
          float absDiff = abs(sampleZ - centerZ);
          if (absDiff < maxRange && diff > bias) {
            float rangeCheck = 1.0 - smoothstep(bias, maxRange, absDiff);
            occlusion += smoothstep(bias, bias + 0.35 + centerZ * 0.04, diff) * rangeCheck;
          }
        }
      }
      float rawAo = 1.0 - (occlusion / 16.0) * 1.48;
      ao = mix(1.0, clamp(rawAo, 0.38, 1.0), distFade);

      // 6-step short-range Screen-Space Contact Shadows (SSCS) raymarch toward sun (~0.55m)
      vec3 sunDir = normalize(uSunViewDir);
      vec3 originView = reconstructViewPos(vUv, centerZ);
      float rayLen = 0.55;
      float stepLen = rayLen / 6.0;
      float thickness = 0.14 + centerZ * 0.018;
      float contactShadow = 0.0;

      for (int s = 0; s < 6; s++) {
        float dist = (float(s) + 0.35 + ign * 0.5) * stepLen;
        vec3 samplePos = originView + sunDir * dist;
        if (samplePos.z >= -uCameraNear) break;
        vec2 rayUv = projectViewToUv(samplePos);
        if (rayUv.x <= 0.001 || rayUv.x >= 0.999 || rayUv.y <= 0.001 || rayUv.y >= 0.999) break;

        float rayDepthRaw = texture2D(tDepth, rayUv).x;
        if (rayDepthRaw < 0.99995) {
          float sceneZ = linearizeDepth(rayDepthRaw);
          float rayZ = -samplePos.z;
          float deltaZ = rayZ - sceneZ;
          float stepBias = 0.025 + centerZ * 0.004;
          if (deltaZ > stepBias && deltaZ < thickness) {
            float fade = 1.0 - (dist / rayLen);
            float hit = smoothstep(stepBias, stepBias + 0.06, deltaZ) * (1.0 - smoothstep(thickness * 0.55, thickness, deltaZ));
            contactShadow = max(contactShadow, hit * fade);
          }
        }
      }
      float sscsFade = 1.0 - smoothstep(26.0, 52.0, centerZ);
      ao *= mix(1.0, 1.0 - contactShadow * 0.48, sscsFade);
      ao = clamp(ao, 0.36, 1.0);
    } else {
      // Standard: precomputed 8-tap Vogel disk offsets (r = sqrt((i + 0.5) / 8), theta = i * 2.39996323)
      vec2 vogelDisk[8];
      vogelDisk[0] = vec2( 0.250000,  0.000000);
      vogelDisk[1] = vec2(-0.319290,  0.292496);
      vogelDisk[2] = vec2( 0.048872, -0.556877);
      vogelDisk[3] = vec2( 0.402444,  0.524918);
      vogelDisk[4] = vec2(-0.738535, -0.130636);
      vogelDisk[5] = vec2( 0.699605, -0.445031);
      vogelDisk[6] = vec2(-0.234004,  0.870484);
      vogelDisk[7] = vec2(-0.446271, -0.859268);

      float occlusion = 0.0;
      for (int i = 0; i < 8; i++) {
        vec2 dir = rotMat * vogelDisk[i];
        vec2 offset = vec2(dir.x * invAspect, dir.y) * uvRadius;
        vec2 tapUv = clamp(vUv + offset, 0.001, 0.999);

        float sampleDepth = texture2D(tDepth, tapUv).x;
        if (sampleDepth < 0.99995) {
          float sampleZ = linearizeDepth(sampleDepth);
          float diff = centerZ - sampleZ;
          float absDiff = abs(sampleZ - centerZ);
          if (absDiff < maxRange && diff > bias) {
            float rangeCheck = 1.0 - smoothstep(bias, maxRange, absDiff);
            occlusion += smoothstep(bias, bias + 0.35 + centerZ * 0.04, diff) * rangeCheck;
          }
        }
      }

      float rawAo = 1.0 - (occlusion / 8.0) * 1.35;
      ao = mix(1.0, clamp(rawAo, 0.42, 1.0), distFade);
    }

    gl_FragColor = vec4(ao, ao, ao, 1.0);
  }
`;

// 5-tap depth-aware bilateral cross blur (half-resolution)
const SSAO_BLUR_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tSsao;
  uniform sampler2D tDepth;
  uniform vec2 uTexelSize;
  uniform float uCameraNear;
  uniform float uCameraFar;
  uniform float uDepthCutoff;
  varying vec2 vUv;

  float linearizeDepth(float depthSample) {
    float zNdc = depthSample * 2.0 - 1.0;
    return (2.0 * uCameraNear * uCameraFar) / max(uCameraFar + uCameraNear - zNdc * (uCameraFar - uCameraNear), 1e-4);
  }

  void main() {
    float centerDepth = texture2D(tDepth, vUv).x;
    if (centerDepth >= uDepthCutoff) {
      gl_FragColor = vec4(1.0);
      return;
    }

    float centerZ = linearizeDepth(centerDepth);
    if (centerZ > 58.0) {
      gl_FragColor = vec4(1.0);
      return;
    }

    float centerAo = texture2D(tSsao, vUv).r;
    float invSigma = 1.0 / max(0.35 + centerZ * 0.045, 0.35);

    vec2 offsets[4];
    offsets[0] = vec2(-uTexelSize.x, 0.0);
    offsets[1] = vec2( uTexelSize.x, 0.0);
    offsets[2] = vec2(0.0, -uTexelSize.y);
    offsets[3] = vec2(0.0,  uTexelSize.y);

    float sum = centerAo * 2.0;
    float wSum = 2.0;

    for (int i = 0; i < 4; i++) {
      vec2 tapUv = clamp(vUv + offsets[i], 0.001, 0.999);
      float tapDepth = texture2D(tDepth, tapUv).x;
      if (tapDepth < 0.99995) {
        float tapZ = linearizeDepth(tapDepth);
        float zDelta = abs(tapZ - centerZ) * invSigma;
        float w = exp(-zDelta * zDelta * 2.5);
        sum += texture2D(tSsao, tapUv).r * w;
        wSum += w;
      }
    }

    float ao = clamp(sum / max(wSum, 1e-4), 0.42, 1.0);
    gl_FragColor = vec4(ao, ao, ao, 1.0);
  }
`;

const COMPOSITE_FRAG = /* glsl */ `
  precision highp float;
  #define COLOR_PREC highp

  uniform sampler2D tScene;
  uniform sampler2D tDepth;
  uniform sampler2D tSsao;
  uniform sampler2D tBloom;
  uniform sampler2D tBloomMid;
  uniform sampler2D tBloomWide;
  uniform vec2 uRes;
  uniform float uCamNear;
  uniform float uCamFar;
  uniform float uHasDepth;
  uniform float uSsaoStrength;
  uniform float uBloomStrength;
  uniform float uMotionBlur;
  uniform float uAspect;
  uniform float uRoostPulse;
  uniform float uImpactPulse;
  uniform float uLandingPulse;
  uniform float uSpeed01;
  uniform float uTime;
  uniform float uExposure;
  uniform int uToneMappingMode; // 0 = None, 1 = Linear, 2 = Reinhard, 3 = ACESFilmic
  uniform int uOutputSRGB;      // 1 = apply IEC 61966-2-1 linear->sRGB
  uniform float uSkipToneMap;   // 1.0 = Pass 1 already tone-mapped (8-bit UnsignedByteType fallback)
  uniform vec3 uShadowTint;
  uniform vec3 uHighlightTint;
  uniform float uUltraMode;
  uniform vec2 uSunScreenPos;
  uniform float uSunVisible;
  uniform float uDofStrength;
  uniform float uHazeStrength;

  varying vec2 vUv;

  vec3 RRTAndODTFit(vec3 v) {
    vec3 a = v * (v + 0.0245786) - 0.000090537;
    vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
  }

  // Exact match to Three.js r187 ACESFilmicToneMapping
  vec3 applyACESFilmic(vec3 color, float exposure) {
    const mat3 ACESInputMat = mat3(
      vec3(0.59719, 0.07600, 0.02840),
      vec3(0.35458, 0.90834, 0.13383),
      vec3(0.04823, 0.01566, 0.83777)
    );
    const mat3 ACESOutputMat = mat3(
      vec3( 1.60475, -0.10208, -0.00327),
      vec3(-0.53108,  1.10813, -0.07276),
      vec3(-0.07367, -0.00605,  1.07602)
    );
    color *= exposure / 0.6;
    color = ACESInputMat * color;
    color = RRTAndODTFit(color);
    color = ACESOutputMat * color;
    return clamp(color, 0.0, 1.0);
  }

  vec3 applyToneMap(vec3 c) {
    if (uSkipToneMap > 0.5) {
      return clamp(c, 0.0, 1.0);
    } else if (uToneMappingMode == 3) {
      return applyACESFilmic(c, uExposure);
    } else if (uToneMappingMode == 2) {
      vec3 rc = c * uExposure;
      return clamp(rc / (vec3(1.0) + rc), 0.0, 1.0);
    } else if (uToneMappingMode == 1) {
      return clamp(c * uExposure, 0.0, 1.0);
    }
    return clamp(c, 0.0, 1.0);
  }

  vec3 linearToSRGB(vec3 c) {
    c = clamp(c, 0.0, 1.0);
    vec3 lo = c * 12.92;
    vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
    return mix(hi, lo, vec3(lessThanEqual(c, vec3(0.0031308))));
  }

  // Compress HDR RGB to [0, 1] range for stable luma edge detection in FXAA-lite
  COLOR_PREC float lumaCompressed(COLOR_PREC vec3 c) {
    COLOR_PREC vec3 m = max(c, vec3(0.0));
    COLOR_PREC float l = dot(m, vec3(0.299, 0.587, 0.114));
    return l / (1.0 + l);
  }

  // Linearize hardware depth buffer sample (perspective projection)
  float linearizeDepth(float depthSample) {
    float zNdc = depthSample * 2.0 - 1.0;
    return (2.0 * uCamNear * uCamFar) / max(uCamFar + uCamNear - zNdc * (uCamFar - uCamNear), 1e-4);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  // Procedural soft peripheral bokeh/dust specks for sunlit lens dirt
  float lensDustLayer(vec2 uv, float scale, float drift) {
    vec2 p = uv * scale + vec2(drift, -drift * 0.45);
    vec2 id = floor(p);
    vec2 f = fract(p) - 0.5;
    float rnd = hash21(id);
    if (rnd < 0.72) return 0.0;
    vec2 jitter = (vec2(hash21(id + 13.7), hash21(id + 29.3)) - 0.5) * 0.48;
    float d = length(f - jitter);
    float radius = mix(0.08, 0.24, fract(rnd * 17.3));
    float speck = smoothstep(radius, radius * 0.22, d);
    // Subtle soft bokeh ring on larger flecks
    float alpha = mix(0.35, 1.0, fract(rnd * 7.1));
    return speck * alpha;
  }

  void main() {
    vec2 centered = vUv - 0.5;
    vec2 aspectVec = vec2(centered.x * uAspect, centered.y);
    float r = length(aspectVec);

    // Interleaved gradient noise (reused for jittered radial blur + anti-banding dither)
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

    // 0. Crisp physical landing compression punch (distinct from crash uImpactPulse, no red tint)
    float landingPulse = clamp(uLandingPulse, 0.0, 1.0);
    vec2 sampleUv = vUv;
    if (landingPulse > 0.001) {
      float punchEdge = smoothstep(0.08, 0.90, r);
      vec2 punchDir = length(centered) > 1e-4 ? normalize(centered) : vec2(0.0);
      sampleUv = clamp(vUv - punchDir * (0.008 * landingPulse * punchEdge), 0.001, 0.999);
    }

    // 1. Always run fast 1-pass FXAA-lite edge anti-aliasing + subtle AMD CAS sharpening first
    vec2 invRes = 1.0 / max(uRes, vec2(1.0));
    vec3 cM  = texture2D(tScene, sampleUv).rgb;
    vec3 cNW = texture2D(tScene, clamp(sampleUv + vec2(-invRes.x, -invRes.y) * 0.75, 0.001, 0.999)).rgb;
    vec3 cNE = texture2D(tScene, clamp(sampleUv + vec2( invRes.x, -invRes.y) * 0.75, 0.001, 0.999)).rgb;
    vec3 cSW = texture2D(tScene, clamp(sampleUv + vec2(-invRes.x,  invRes.y) * 0.75, 0.001, 0.999)).rgb;
    vec3 cSE = texture2D(tScene, clamp(sampleUv + vec2( invRes.x,  invRes.y) * 0.75, 0.001, 0.999)).rgb;

    float lM  = lumaCompressed(cM);
    float lNW = lumaCompressed(cNW);
    float lNE = lumaCompressed(cNE);
    float lSW = lumaCompressed(cSW);
    float lSE = lumaCompressed(cSE);

    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
    float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
    float lRange = lMax - lMin;

    vec3 sceneCol;
    if (uUltraMode > 0.5) {
      // Ultra high-quality FXAA (3x3 neighborhood, wider span, subtle sub-pixel AA) for spokes, cables & pine needles
      if (lRange > max(0.0208, lMax * 0.09)) {
        vec3 cN = texture2D(tScene, clamp(sampleUv + vec2(0.0, -invRes.y), 0.001, 0.999)).rgb;
        vec3 cS = texture2D(tScene, clamp(sampleUv + vec2(0.0,  invRes.y), 0.001, 0.999)).rgb;
        vec3 cW = texture2D(tScene, clamp(sampleUv + vec2(-invRes.x, 0.0), 0.001, 0.999)).rgb;
        vec3 cE = texture2D(tScene, clamp(sampleUv + vec2( invRes.x, 0.0), 0.001, 0.999)).rgb;
        float lN = lumaCompressed(cN);
        float lS = lumaCompressed(cS);
        float lW = lumaCompressed(cW);
        float lE = lumaCompressed(cE);

        float lMinHQ = min(lMin, min(min(lN, lS), min(lW, lE)));
        float lMaxHQ = max(lMax, max(max(lN, lS), max(lW, lE)));

        vec2 fxDir = vec2(
          -((lNW + lNE) - (lSW + lSE)),
           ((lNW + lSW) - (lNE + lSE))
        );
        float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
        float rcpDirMin = 1.0 / (min(abs(fxDir.x), abs(fxDir.y)) + dirReduce);
        fxDir = clamp(fxDir * rcpDirMin, vec2(-8.0), vec2(8.0)) * invRes;

        vec3 rgbA = 0.5 * (
          texture2D(tScene, clamp(sampleUv + fxDir * (1.0 / 3.0 - 0.5), 0.001, 0.999)).rgb +
          texture2D(tScene, clamp(sampleUv + fxDir * (2.0 / 3.0 - 0.5), 0.001, 0.999)).rgb
        );
        vec3 rgbB = rgbA * 0.5 + 0.25 * (
          texture2D(tScene, clamp(sampleUv + fxDir * -0.5, 0.001, 0.999)).rgb +
          texture2D(tScene, clamp(sampleUv + fxDir *  0.5, 0.001, 0.999)).rgb
        );
        float lB = lumaCompressed(rgbB);
        vec3 aaCol = (lB < lMinHQ || lB > lMaxHQ) ? rgbA : rgbB;

        // Subtle sub-pixel aliasing blend (preserves fine texture detail)
        float lAvg = (2.0 * (lN + lS + lW + lE) + (lNW + lNE + lSW + lSE)) / 12.0;
        float subPix = clamp(abs(lAvg - lM) / max(lMaxHQ - lMinHQ, 1e-4), 0.0, 1.0);
        subPix = subPix * subPix * (3.0 - 2.0 * subPix);
        vec3 cardAvg = 0.25 * (cN + cS + cW + cE);
        sceneCol = mix(aaCol, cardAvg, subPix * 0.16);
      } else {
        sceneCol = cM;
      }
    } else if (lRange > max(0.0312, lMax * 0.125)) {
      vec2 fxDir = vec2(
        -((lNW + lNE) - (lSW + lSE)),
         ((lNW + lSW) - (lNE + lSE))
      );
      float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
      float rcpDirMin = 1.0 / (min(abs(fxDir.x), abs(fxDir.y)) + dirReduce);
      fxDir = clamp(fxDir * rcpDirMin, vec2(-4.0), vec2(4.0)) * invRes;

      vec3 rgbA = 0.5 * (
        texture2D(tScene, clamp(sampleUv + fxDir * (1.0 / 3.0 - 0.5), 0.001, 0.999)).rgb +
        texture2D(tScene, clamp(sampleUv + fxDir * (2.0 / 3.0 - 0.5), 0.001, 0.999)).rgb
      );
      vec3 rgbB = rgbA * 0.5 + 0.25 * (
        texture2D(tScene, clamp(sampleUv + fxDir * -0.5, 0.001, 0.999)).rgb +
        texture2D(tScene, clamp(sampleUv + fxDir *  0.5, 0.001, 0.999)).rgb
      );
      float lB = lumaCompressed(rgbB);
      sceneCol = (lB < lMin || lB > lMax) ? rgbA : rgbB;
    } else {
      sceneCol = cM;
    }

    // 1a. v48 Photographic 14-tap blue-noise-jittered radial camera-shutter motion blur
    //     + suspension bottom-out vertical shutter-jolt blur (ZERO 2D lines, razor-sharp center sightline)
    vec2 focusDelta = sampleUv - vec2(0.50, 0.55);
    vec2 ellipDelta = vec2(focusDelta.x * 1.05, focusDelta.y * 1.32);
    float ellipDist = length(ellipDelta);
    float speedOpt01 = clamp(uSpeed01, 0.0, 1.0);
    float blurMask = smoothstep(0.24, 0.78, ellipDist);
    float blurMaskSq = blurMask * blurMask;
    float lowerBoost = mix(1.0, 1.36, smoothstep(0.55, 0.0, sampleUv.y));

    float radialReach = (max(uMotionBlur * 1.65, speedOpt01 * 0.038) + landingPulse * 0.014) * blurMaskSq * lowerBoost;
    float vertJoltReach = landingPulse * 0.013 * (0.35 + 0.65 * blurMask);
    float blurAmt = radialReach + vertJoltReach;

    if (radialReach > 0.0004 || vertJoltReach > 0.0002) {
      vec3 acc = sceneCol;
      float wSum = 1.15;
      float jitter = ign - 0.5;
      for (int i = 0; i < 14; i++) {
        float fi = (float(i) + 0.5 + jitter) / 14.0;
        float w = mix(1.30, 0.42, fi);
        vec2 radialStep = -focusDelta * (radialReach * fi * 2.05);
        vec2 vertStep = vec2(0.0, (fi - 0.5) * 2.0 * vertJoltReach);
        vec2 tapUv = clamp(sampleUv + radialStep + vertStep, 0.001, 0.999);
        acc += texture2D(tScene, tapUv).rgb * w;
        wSum += w;
      }
      sceneCol = acc / max(wSum, 1e-4);
    }

    // 1b. Subtle radial chromatic aberration shift on ragdoll / crash impact (±0.0018 * uImpactPulse)
    float caPulse = clamp(uImpactPulse, 0.0, 1.0);
    if (caPulse > 0.005) {
      vec2 radDir = length(centered) > 1e-4 ? normalize(centered) : vec2(0.0);
      vec2 caOffset = radDir * (0.0018 * caPulse * smoothstep(0.38, 0.95, r));
      float rCh = texture2D(tScene, clamp(sampleUv + caOffset, 0.001, 0.999)).r;
      float bCh = texture2D(tScene, clamp(sampleUv - caOffset, 0.001, 0.999)).b;
      sceneCol.r = mix(sceneCol.r, rCh, 0.82);
      sceneCol.b = mix(sceneCol.b, bCh, 0.82);
    }

    // 1c. v48 Real wide-angle lens-edge RGB chromatic dispersion (r^2.4 glass physics at high speed + bottom-out)
    float lensChromaDrive = clamp(smoothstep(0.35, 1.0, speedOpt01) * 0.48 + landingPulse * 0.85, 0.0, 1.0);
    if (lensChromaDrive > 0.01) {
      vec2 lRadDir = length(focusDelta) > 1e-4 ? normalize(focusDelta) : vec2(0.0);
      float lChromaMask = pow(clamp(ellipDist * 1.35, 0.0, 1.0), 2.4);
      vec2 lCaOffset = lRadDir * (0.0044 * lensChromaDrive * lChromaMask);
      float lrCh = texture2D(tScene, clamp(sampleUv + lCaOffset, 0.001, 0.999)).r;
      float lbCh = texture2D(tScene, clamp(sampleUv - lCaOffset, 0.001, 0.999)).b;
      sceneCol.r = mix(sceneCol.r, lrCh, 0.80);
      sceneCol.b = mix(sceneCol.b, lbCh, 0.80);
    }

    // 1d. Half-resolution depth-aware SSAO contact occlusion (before bloom/tonemapping/CAS)
    if (uHasDepth > 0.5 && uSsaoStrength > 0.001) {
      float ao = clamp(texture2D(tSsao, sampleUv).r, 0.42, 1.0);
      sceneCol *= mix(1.0, ao, uSsaoStrength);
    }

    // 1e. Ultra Cinematic far-field Depth of Field (Menu / Finish / Crash when uDofStrength > 0)
    if (uUltraMode > 0.5 && uDofStrength > 0.001 && uHasDepth > 0.5) {
      float centerDofZ = linearizeDepth(texture2D(tDepth, sampleUv).x);
      float coc = smoothstep(18.0, 90.0, centerDofZ) * clamp(uDofStrength, 0.0, 1.0);
      if (coc > 0.002) {
        vec2 dofRadius = vec2(invRes.y * (1.0 / max(uAspect, 0.5)), invRes.y) * (coc * 9.5);
        vec2 poisson[8];
        poisson[0] = vec2(-0.326, -0.406);
        poisson[1] = vec2(-0.840, -0.074);
        poisson[2] = vec2(-0.696,  0.457);
        poisson[3] = vec2(-0.203,  0.621);
        poisson[4] = vec2( 0.962, -0.195);
        poisson[5] = vec2( 0.473, -0.480);
        poisson[6] = vec2( 0.519,  0.767);
        poisson[7] = vec2( 0.185, -0.893);

        vec3 dofAcc = sceneCol;
        float dofW = 1.0;
        for (int i = 0; i < 8; i++) {
          vec2 tapUv = clamp(sampleUv + poisson[i] * dofRadius, 0.001, 0.999);
          float tapZ = linearizeDepth(texture2D(tDepth, tapUv).x);
          float tapMask = smoothstep(16.0, 82.0, tapZ);
          float w = mix(0.08, 1.0, tapMask);
          dofAcc += max(texture2D(tScene, tapUv).rgb, vec3(0.0)) * w;
          dofW += w;
        }
        sceneCol = mix(sceneCol, dofAcc / max(dofW, 1e-4), smoothstep(0.0, 0.35, coc));
      }
    }

    // 1f. Height-based screen-space Aerial Perspective / Valley Haze (high/ultra only; foreground < 50m untouched)
    if (uHasDepth > 0.5 && uHazeStrength > 0.001) {
      float hazeRawDepth = texture2D(tDepth, sampleUv).x;
      if (hazeRawDepth < 0.9995) {
        float hazeLinearZ = linearizeDepth(hazeRawDepth);
        float distGate = smoothstep(50.0, 260.0, hazeLinearZ);
        float expFalloff = 1.0 - exp(-max(hazeLinearZ - 50.0, 0.0) * 0.0052);
        float valleyBand = mix(0.28, 1.0, 1.0 - smoothstep(0.35, 0.78, vUv.y));
        vec2 sunDelta = (uSunScreenPos - vUv) * vec2(uAspect, 1.0);
        float sunScatter = exp(-dot(sunDelta, sunDelta) * 2.6) * clamp(uSunVisible, 0.0, 1.0);
        vec3 coolValley = vec3(0.34, 0.44, 0.62);
        vec3 warmSunset = vec3(0.95, 0.66, 0.48);
        vec3 hazeColor = mix(coolValley, warmSunset, clamp(sunScatter * 0.92, 0.0, 1.0));
        float skyEdgeFade = 1.0 - smoothstep(0.9985, 0.9995, hazeRawDepth);
        float hazeAlpha = clamp(distGate * expFalloff * valleyBand * skyEdgeFade * uHazeStrength, 0.0, 0.42);
        sceneCol = mix(sceneCol, hazeColor, hazeAlpha);
      }
    }

    // 2. 3-level selective HDR bloom (1/4-res tight + 1/8-res mid + 1/16-res wide corona)
    COLOR_PREC vec3 bloomTight = max(texture2D(tBloom, sampleUv).rgb, vec3(0.0));
    COLOR_PREC vec3 bloomMid = max(texture2D(tBloomMid, sampleUv).rgb, vec3(0.0));
    COLOR_PREC vec3 bloomWide = max(texture2D(tBloomWide, sampleUv).rgb, vec3(0.0));
    COLOR_PREC vec3 bloomCol = bloomTight * 0.42 + bloomMid * 0.36 + bloomWide * 0.22;
    COLOR_PREC vec3 hdr = max(sceneCol, vec3(0.0)) + bloomCol * uBloomStrength;

    // 2b. Ultra Screen-Space Volumetric Sun Shafts (God-Rays) + Anamorphic Flare & Lens Dirt
    if (uUltraMode > 0.5 && uSunVisible > 0.01) {
      float sunVis = clamp(uSunVisible, 0.0, 1.0);
      vec2 toSun = uSunScreenPos - sampleUv;
      vec2 sunDeltaAspect = vec2(toSun.x * uAspect, toSun.y);
      float sunDist = length(sunDeltaAspect);

      // 10-tap jittered radial sun-shaft scattering masked by sky/far depth & bright halo
      vec2 rayStep = toSun * (0.72 / 10.0);
      vec2 rayUv = sampleUv + rayStep * ign;
      float illumDecay = 1.0;
      vec3 shaftAcc = vec3(0.0);
      for (int i = 0; i < 10; i++) {
        rayUv = clamp(rayUv + rayStep, 0.001, 0.999);
        vec3 sCol = max(texture2D(tBloomMid, rayUv).rgb, vec3(0.0));
        float skyMask = 1.0;
        if (uHasDepth > 0.5) {
          float sDepth = texture2D(tDepth, rayUv).x;
          skyMask = smoothstep(0.96, 0.9992, sDepth);
        }
        float sLuma = dot(sCol, vec3(0.2126, 0.7152, 0.0722));
        float haloMask = smoothstep(0.12, 0.95, sLuma);
        shaftAcc += sCol * max(skyMask, haloMask * 0.45) * illumDecay;
        illumDecay *= 0.88;
      }
      float shaftRadialFade = 1.0 - smoothstep(0.15, 1.35, sunDist);
      float skyClipDamp = 1.0 - smoothstep(0.75, 1.35, dot(hdr, vec3(0.299, 0.587, 0.114)));
      vec3 shaftTint = vec3(1.0, 0.90, 0.74);
      hdr += shaftAcc * (0.028 * sunVis * shaftRadialFade * skyClipDamp) * shaftTint;

      // Subtle horizontal anamorphic magenta-gold lens streak
      float dy = abs(sampleUv.y - uSunScreenPos.y);
      float dx = abs(sampleUv.x - uSunScreenPos.x);
      float streakVert = exp(-dy * 42.0);
      float streakHoriz = exp(-dx * 3.4);
      float coreHoriz = exp(-dx * 11.0);
      vec3 anamorphicCol = mix(vec3(0.95, 0.38, 0.78), vec3(1.0, 0.82, 0.52), coreHoriz);
      hdr += anamorphicCol * (streakVert * streakHoriz * 0.14 * sunVis);

      // Delicate procedural lens dust shimmer when looking toward the sun
      float sunDustMask = (1.0 - smoothstep(0.08, 0.95, sunDist)) * smoothstep(0.12, 0.65, r);
      if (sunDustMask > 0.004) {
        vec2 sDustUv = vec2(centered.x * uAspect, centered.y) + 0.5;
        float sd1 = lensDustLayer(sDustUv + vec2(1.7, 2.3), 11.0, uTime * 0.012);
        float sd2 = lensDustLayer(sDustUv + vec2(-2.4, 0.8), 19.0, -uTime * 0.018);
        float shimmer = 0.85 + 0.15 * sin(uTime * 2.1 + sunDist * 14.0);
        hdr += vec3(1.0, 0.86, 0.68) * (sd1 * 0.6 + sd2 * 0.4) * sunDustMask * sunVis * shimmer * 0.065;
      }
    }

    // 3. Dynamic sunlit lens dirt / dust specks along screen periphery (gated by actual bloom energy)
    float pulse = clamp(uRoostPulse * 0.85 + uImpactPulse * 1.15, 0.0, 1.4);
    float periphMask = smoothstep(0.28, 0.76, r);
    if (periphMask > 0.002 && pulse > 0.005) {
      vec2 dustUv = vec2(centered.x * uAspect, centered.y) + 0.5;
      float d1 = lensDustLayer(dustUv, 9.0, uTime * 0.015);
      float d2 = lensDustLayer(dustUv + vec2(3.1, -1.7), 16.0, -uTime * 0.022);
      float dirt = (d1 * 0.65 + d2 * 0.45) * periphMask;

      // Subtle warm golden sunlit tint (shifts slightly rose on impactPulse)
      COLOR_PREC float bloomEnergy = dot(bloomCol, vec3(0.2126, 0.7152, 0.0722));
      COLOR_PREC float litBoost = smoothstep(0.15, 0.75, bloomEnergy);
      COLOR_PREC vec3 speckCol = mix(vec3(1.0, 0.82, 0.60), vec3(1.0, 0.52, 0.72), clamp(uImpactPulse * 0.55, 0.0, 0.55));
      hdr += speckCol * dirt * pulse * litBoost * 0.07;
    }

    // 3b. Multiplicative peripheral impact vignette on crash (uImpactPulse)
    if (caPulse > 0.005) {
      float impVig = smoothstep(0.38, 0.96, r) * caPulse;
      hdr *= mix(vec3(1.0), vec3(0.62, 0.28, 0.34), impVig * 0.55);
    }

    // 3c. Very subtle high-speed edge vignette above 60 km/h (leaves center completely untouched)
    float speedVig = clamp(uSpeed01, 0.0, 1.0) * smoothstep(0.42, 0.96, r);
    hdr *= 1.0 - speedVig * 0.16;

    // 4. Exact tone mapping matching renderer.toneMapping & toneMappingExposure
    //    (skipped on 8-bit fallback when Pass 1 already applied tone mapping)
    COLOR_PREC vec3 col = applyToneMap(hdr);

    // 4b. Post-ACES split-toning & subtle micro-contrast S-curve
    //     (cool alpine slate shadows, warm sunlit highlight polish)
    COLOR_PREC float cLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    COLOR_PREC float shadowMask = 1.0 - smoothstep(0.08, 0.48, cLuma);
    COLOR_PREC float highlightMask = smoothstep(0.55, 0.95, cLuma);
    col *= mix(vec3(1.0), uShadowTint, shadowMask * 0.65);
    col *= mix(vec3(1.0), uHighlightTint, highlightMask * 0.55);
    if (uUltraMode > 0.5) {
      COLOR_PREC float deepShadow = 1.0 - smoothstep(0.0, 0.32, cLuma);
      col += vec3(0.006, 0.010, 0.018) * deepShadow;
      col = mix(col, col * vec3(1.03, 1.00, 0.96), highlightMask * 0.32);
    }
    COLOR_PREC vec3 sCurve = col * col * (3.0 - 2.0 * col);
    col = clamp(mix(col, sCurve, 0.06), 0.0, 1.0);

    // 4c. Subtle AMD CAS-style contrast-adaptive sharpening in compressed [0, 1) space
    //     (gated early when suppressed by motion blur/impacts; avoids 5 redundant ACESFilmic mat3s)
    COLOR_PREC float casGate = (1.0 - smoothstep(0.0, 0.008, blurAmt)) * (1.0 - clamp(uImpactPulse + uLandingPulse, 0.0, 1.0));
    if (casGate > 0.001 && lRange > max(0.0312, lMax * 0.125)) {
      COLOR_PREC vec3 pM  = max(cM,  vec3(0.0));
      COLOR_PREC vec3 pNW = max(cNW, vec3(0.0));
      COLOR_PREC vec3 pNE = max(cNE, vec3(0.0));
      COLOR_PREC vec3 pSW = max(cSW, vec3(0.0));
      COLOR_PREC vec3 pSE = max(cSE, vec3(0.0));
      COLOR_PREC vec3 nM  = pM  / (vec3(1.0) + pM);
      COLOR_PREC vec3 nNW = pNW / (vec3(1.0) + pNW);
      COLOR_PREC vec3 nNE = pNE / (vec3(1.0) + pNE);
      COLOR_PREC vec3 nSW = pSW / (vec3(1.0) + pSW);
      COLOR_PREC vec3 nSE = pSE / (vec3(1.0) + pSE);
      COLOR_PREC vec3 minC = min(nM, min(min(nNW, nNE), min(nSW, nSE)));
      COLOR_PREC vec3 maxC = max(nM, max(max(nNW, nNE), max(nSW, nSE)));
      COLOR_PREC vec3 amp = clamp(min(minC, 1.0 - maxC) / max(maxC, vec3(1e-4)), 0.0, 1.0);
      amp *= 1.0 - smoothstep(0.45, 0.85, lRange) * 0.75;
      COLOR_PREC vec3 wCas = -0.045 * sqrt(amp);
      COLOR_PREC vec3 avg4 = (nNW + nNE + nSW + nSE) * 0.25;
      COLOR_PREC vec3 sharp = (nM + wCas * avg4 * 4.0) / max(vec3(1.0) + wCas * 4.0, vec3(0.25));
      sharp = clamp(sharp, minC, maxC);
      col = clamp(col + (sharp - nM) * casGate, 0.0, 1.0);
    }

    // 5. Output sRGB encoding when renderer.outputColorSpace === SRGBColorSpace
    if (uOutputSRGB == 1) {
      col = linearToSRGB(col);
    }

    // 5b. Subtle triangular dither to eliminate 8-bit sky gradient banding
    float n2 = fract(52.9829189 * fract(dot(gl_FragCoord.xy + vec2(17.0, 31.0), vec2(0.06711056, 0.00583715))));
    col = clamp(col + (ign + n2 - 1.0) / 255.0, 0.0, 1.0);

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class PostProcessPipeline {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {object} [options]
   * @param {number} [options.width]
   * @param {number} [options.height]
   * @param {number} [options.dpr]
   * @param {boolean} [options.enabled=false]
   * @param {number} [options.bloomStrength=0.26]
   * @param {number} [options.bloomThreshold=1.12]
   * @param {boolean} [options.ssaoEnabled=true]
   * @param {number} [options.ssaoStrength=0.48]
   */
  constructor(renderer, {
    width = 1280,
    height = 720,
    dpr = 1,
    enabled = false,
    bloomStrength = 0.26,
    bloomThreshold = 1.12,
    ssaoEnabled = true,
    ssaoStrength = 0.48,
  } = {}) {
    this._renderer = renderer;
    this._width = Math.max(1, Math.floor(width));
    this._height = Math.max(1, Math.floor(height));
    this._dpr = Math.max(0.5, Math.min(3, dpr || 1));
    this._enabled = Boolean(enabled);
    this._bloomStrength = bloomStrength;
    this._bloomThreshold = bloomThreshold;
    this._ssaoEnabled = Boolean(ssaoEnabled);
    this._ssaoStrength = Math.max(0, Math.min(0.85, Number.isFinite(ssaoStrength) ? ssaoStrength : 0.48));
    this._disposed = false;

    // Lazy GPU resources (allocated ONLY when enabled === true)
    this._allocated = false;
    this._useHalfFloat = true;
    this._hasDepthTexture = false;
    this._sceneRT = null;
    this._depthTexture = null;
    this._whiteTexture = null;
    this._ssaoTarget = null;
    this._ssaoBlurTarget = null;
    this._bloomRTA = null;
    this._bloomRTB = null;
    this._bloomRTA2 = null;
    this._bloomRTB2 = null;
    this._bloomRTA3 = null;
    this._bloomRTB3 = null;
    this._fsGeo = null;
    this._fsCamera = null;
    this._ssaoMat = null;
    this._ssaoBlurMat = null;
    this._extractMat = null;
    this._blurMat = null;
    this._compositeMat = null;
    this._ssaoScene = null;
    this._ssaoBlurScene = null;
    this._extractScene = null;
    this._blurScene = null;
    this._compositeScene = null;

    // Internal smooth decay states for pulses
    this._roostPulseSmooth = 0;
    this._impactPulseSmooth = 0;
    this._landingPulseSmooth = 0;
    this._timeSec = 0;
    this._lastNowMs = 0;
    this._shadowTint = new THREE.Vector3(0.97, 0.99, 1.04);
    this._highlightTint = new THREE.Vector3(1.04, 1.01, 0.96);

    // Ultra graphics tier (strictly gated; default false leaves low/medium/high 100% unchanged)
    this._ultraMode = false;
    this._sunScreenPos = new THREE.Vector2(0.5, 0.72);
    this._sunVisible = 0.0;
    this._sunViewDir = new THREE.Vector3(0.0, 0.6, -0.8).normalize();
    this._dofStrength = 0.0;
    this._hazeStrength = 0.0;
    this._tanHalfFov = new THREE.Vector2(1.0, 0.5625);

    if (this._enabled) {
      this._ensureResources();
    }
  }

  _detectHalfFloatSupport() {
    const renderer = this._renderer;
    if (!renderer || typeof renderer.getContext !== 'function') return false;
    const gl = renderer.getContext();
    if (!gl) return false;
    const isWebGL2 = Boolean(renderer.capabilities?.isWebGL2);
    if (isWebGL2) {
      return Boolean(
        gl.getExtension('EXT_color_buffer_float') ||
        gl.getExtension('EXT_color_buffer_half_float')
      );
    }
    return Boolean(
      gl.getExtension('EXT_color_buffer_half_float') &&
      gl.getExtension('OES_texture_half_float_linear')
    );
  }

  _detectDepthTextureSupport() {
    const renderer = this._renderer;
    if (!renderer || typeof renderer.getContext !== 'function') return false;
    const gl = renderer.getContext();
    if (!gl) return false;
    if (renderer.capabilities?.isWebGL2) return true;
    return Boolean(gl.getExtension('WEBGL_depth_texture'));
  }

  _getRenderTargetSizes() {
    const pw = Math.max(1, Math.floor(this._width * this._dpr));
    const ph = Math.max(1, Math.floor(this._height * this._dpr));
    const hw = Math.max(1, Math.floor(pw * 0.5));
    const hh = Math.max(1, Math.floor(ph * 0.5));
    const bw = Math.max(1, Math.floor(pw * 0.25));
    const bh = Math.max(1, Math.floor(ph * 0.25));
    const bw2 = Math.max(1, Math.floor(pw * 0.125));
    const bh2 = Math.max(1, Math.floor(ph * 0.125));
    const bw3 = Math.max(1, pw >> 4);
    const bh3 = Math.max(1, ph >> 4);
    return { pw, ph, hw, hh, bw, bh, bw2, bh2, bw3, bh3 };
  }

  _makeDepthTexture(w, h) {
    const dt = new THREE.DepthTexture(w, h);
    dt.format = THREE.DepthFormat;
    dt.type = THREE.UnsignedIntType;
    dt.minFilter = THREE.NearestFilter;
    dt.magFilter = THREE.NearestFilter;
    return dt;
  }

  _makeRT(w, h, type, depthBuffer, depthTexture = null, format = THREE.RGBAFormat) {
    const opts = {
      type,
      format,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer,
      stencilBuffer: false,
      generateMipmaps: false,
      // Explicitly 0: in vendor/three/three.module.js setupDepthTexture(), DepthTexture is
      // attached via gl.framebufferTexture2D (single-sampled) unless WEBGL_multisampled_render_to_texture
      // is present. Mixing multisampled color/depth with a single-sampled DepthTexture causes
      // FRAMEBUFFER_INCOMPLETE_MULTISAMPLE / INVALID_FRAMEBUFFER_OPERATION in WebGL2.
      // Ultra mode instead runs a high-quality FXAA pass in COMPOSITE_FRAG (before CAS).
      samples: 0,
    };
    if (depthTexture) {
      opts.depthTexture = depthTexture;
    }
    return new THREE.WebGLRenderTarget(w, h, opts);
  }

  _isFramebufferComplete(rt) {
    const renderer = this._renderer;
    const gl = renderer && typeof renderer.getContext === 'function' ? renderer.getContext() : null;
    if (
      !gl ||
      typeof gl.checkFramebufferStatus !== 'function' ||
      typeof renderer.getRenderTarget !== 'function' ||
      typeof renderer.setRenderTarget !== 'function'
    ) {
      return true;
    }
    const prevTarget = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(rt);
      return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    } finally {
      if (renderer.getRenderTarget() !== prevTarget) {
        renderer.setRenderTarget(prevTarget);
      }
    }
  }

  _ensureResources() {
    if (this._allocated || this._disposed) return;

    this._useHalfFloat = this._detectHalfFloatSupport();
    this._hasDepthTexture = this._detectDepthTextureSupport();
    const { pw, ph, hw, hh, bw, bh, bw2, bh2, bw3, bh3 } = this._getRenderTargetSizes();

    let rtType = this._useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this._depthTexture = this._hasDepthTexture ? this._makeDepthTexture(pw, ph) : null;
    this._sceneRT = this._makeRT(pw, ph, rtType, true, this._depthTexture);

    // Framebuffer completeness guard:
    //   1) If HalfFloat + Depth fails, retry UnsignedByte + Depth.
    //   2) If DepthTexture itself fails, retry without DepthTexture.
    if (!this._isFramebufferComplete(this._sceneRT)) {
      this._sceneRT.dispose();
      if (this._useHalfFloat) {
        this._useHalfFloat = false;
        rtType = THREE.UnsignedByteType;
        if (!this._depthTexture && this._hasDepthTexture) {
          this._depthTexture = this._makeDepthTexture(pw, ph);
        }
        this._sceneRT = this._makeRT(pw, ph, rtType, true, this._depthTexture);
      }
      if (!this._isFramebufferComplete(this._sceneRT) && this._hasDepthTexture) {
        this._sceneRT.dispose();
        if (this._depthTexture) {
          this._depthTexture.dispose();
          this._depthTexture = null;
        }
        this._hasDepthTexture = false;
        this._sceneRT = this._makeRT(pw, ph, rtType, true, null);
      }
    }

    // Half-res SSAO render targets (1-channel RedFormat on WebGL2 cuts bandwidth 4x)
    const ssaoFormat = this._renderer?.capabilities?.isWebGL2
      ? THREE.RedFormat
      : THREE.RGBAFormat;
    this._ssaoTarget = this._makeRT(hw, hh, THREE.UnsignedByteType, false, null, ssaoFormat);
    this._ssaoBlurTarget = this._makeRT(hw, hh, THREE.UnsignedByteType, false, null, ssaoFormat);

    // Use mediump float precision for safe color/bloom/luma/split-tone passes on mobile/coarse-pointer devices
    const colorPrec = detectCoarsePointer() ? 'mediump' : 'highp';
    const bloomExtractFrag = BLOOM_EXTRACT_FRAG.replace('precision highp float;', `precision ${colorPrec} float;`);
    const gaussBlurFrag = GAUSS_BLUR_FRAG.replace('precision highp float;', `precision ${colorPrec} float;`);
    const compositeFrag = COMPOSITE_FRAG.replace('#define COLOR_PREC highp', `#define COLOR_PREC ${colorPrec}`);

    this._bloomRTA = this._makeRT(bw, bh, rtType, false);
    this._bloomRTB = this._makeRT(bw, bh, rtType, false);
    this._bloomRTA2 = this._makeRT(bw2, bh2, rtType, false);
    this._bloomRTB2 = this._makeRT(bw2, bh2, rtType, false);
    this._bloomRTA3 = this._makeRT(bw3, bh3, rtType, false);
    this._bloomRTB3 = this._makeRT(bw3, bh3, rtType, false);

    // Fullscreen triangle (zero diagonal seam, minimal vertex shader work)
    const fsGeo = new THREE.BufferGeometry();
    fsGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)
    );
    this._fsGeo = fsGeo;

    this._fsCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const threshold = this._useHalfFloat
      ? this._bloomThreshold
      : Math.min(this._bloomThreshold, 0.78);

    const whiteData = new Uint8Array([255, 255, 255, 255]);
    const whiteTex = new THREE.DataTexture(whiteData, 1, 1, THREE.RGBAFormat);
    whiteTex.minFilter = THREE.NearestFilter;
    whiteTex.magFilter = THREE.NearestFilter;
    whiteTex.wrapS = THREE.ClampToEdgeWrapping;
    whiteTex.wrapT = THREE.ClampToEdgeWrapping;
    whiteTex.generateMipmaps = false;
    whiteTex.needsUpdate = true;
    this._whiteTexture = whiteTex;
    const depthOrWhite = this._depthTexture || this._whiteTexture;

    this._ssaoMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: SSAO_FRAG,
      uniforms: {
        tDepth: { value: depthOrWhite },
        uCameraNear: { value: 0.1 },
        uCameraFar: { value: 1000.0 },
        uDepthCutoff: { value: 0.99995 },
        uRadius: { value: 0.38 },
        uAspect: { value: this._width / Math.max(1, this._height) },
        uUltraMode: { value: this._ultraMode ? 1.0 : 0.0 },
        uSunViewDir: { value: this._sunViewDir.clone() },
        uTanHalfFov: { value: this._tanHalfFov.clone() },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this._ssaoBlurMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: SSAO_BLUR_FRAG,
      uniforms: {
        tSsao: { value: this._ssaoTarget.texture },
        tDepth: { value: depthOrWhite },
        uTexelSize: { value: new THREE.Vector2(1 / hw, 1 / hh) },
        uCameraNear: { value: 0.1 },
        uCameraFar: { value: 1000.0 },
        uDepthCutoff: { value: 0.99995 },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this._extractMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: bloomExtractFrag,
      uniforms: {
        tDiffuse: { value: null },
        uTexelSize: { value: new THREE.Vector2(1 / pw, 1 / ph) },
        uThreshold: { value: threshold },
        uKnee: { value: 0.22 },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this._blurMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: gaussBlurFrag,
      uniforms: {
        tDiffuse: { value: null },
        uDirection: { value: new THREE.Vector2(1, 0) },
        uTexelSize: { value: new THREE.Vector2(1 / bw, 1 / bh) },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this._compositeMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: compositeFrag,
      uniforms: {
        tScene: { value: null },
        tDepth: { value: depthOrWhite },
        tSsao: { value: this._ssaoBlurTarget.texture },
        tBloom: { value: null },
        tBloomMid: { value: null },
        tBloomWide: { value: null },
        uRes: { value: new THREE.Vector2(pw, ph) },
        uCamNear: { value: 0.1 },
        uCamFar: { value: 1000.0 },
        uHasDepth: { value: this._hasDepthTexture ? 1.0 : 0.0 },
        uSsaoStrength: { value: this._ssaoEnabled && this._hasDepthTexture ? this._ssaoStrength : 0.0 },
        uBloomStrength: { value: this._bloomStrength },
        uMotionBlur: { value: 0 },
        uAspect: { value: this._width / Math.max(1, this._height) },
        uRoostPulse: { value: 0 },
        uImpactPulse: { value: 0 },
        uLandingPulse: { value: 0 },
        uSpeed01: { value: 0 },
        uTime: { value: 0 },
        uExposure: { value: 1.0 },
        uToneMappingMode: { value: 3 },
        uOutputSRGB: { value: 1 },
        uSkipToneMap: { value: this._useHalfFloat ? 0.0 : 1.0 },
        uShadowTint: { value: this._shadowTint.clone() },
        uHighlightTint: { value: this._highlightTint.clone() },
        uUltraMode: { value: this._ultraMode ? 1.0 : 0.0 },
        uSunScreenPos: { value: this._sunScreenPos.clone() },
        uSunVisible: { value: this._sunVisible },
        uDofStrength: { value: this._dofStrength },
        uHazeStrength: { value: this._hazeStrength },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    const ssaoMesh = new THREE.Mesh(fsGeo, this._ssaoMat);
    ssaoMesh.frustumCulled = false;
    this._ssaoScene = new THREE.Scene();
    this._ssaoScene.add(ssaoMesh);

    const ssaoBlurMesh = new THREE.Mesh(fsGeo, this._ssaoBlurMat);
    ssaoBlurMesh.frustumCulled = false;
    this._ssaoBlurScene = new THREE.Scene();
    this._ssaoBlurScene.add(ssaoBlurMesh);

    const extractMesh = new THREE.Mesh(fsGeo, this._extractMat);
    extractMesh.frustumCulled = false;
    this._extractScene = new THREE.Scene();
    this._extractScene.add(extractMesh);

    const blurMesh = new THREE.Mesh(fsGeo, this._blurMat);
    blurMesh.frustumCulled = false;
    this._blurScene = new THREE.Scene();
    this._blurScene.add(blurMesh);

    const compMesh = new THREE.Mesh(fsGeo, this._compositeMat);
    compMesh.frustumCulled = false;
    this._compositeScene = new THREE.Scene();
    this._compositeScene.add(compMesh);

    this._allocated = true;
  }

  /**
   * Enable or disable post-processing at runtime.
   * When enabled, render targets are lazily allocated.
   * When disabled, all allocated WebGLRenderTargets and GPU resources are immediately disposed.
   * @param {boolean} enabled
   */
  setEnabled(enabled) {
    const next = Boolean(enabled);
    if (this._disposed) return;
    this._enabled = next;
    if (next && !this._allocated) {
      this._ensureResources();
    } else if (!next && this._allocated) {
      this._releaseResources();
    }
  }

  /**
   * Invalidate and clear stale GPU render target/resource handles after a WebGL
   * context loss/restore so they are lazily recreated on the next enabled render pass.
   */
  handleContextRestored() {
    if (this._disposed) return;
    this._releaseResources();
  }

  /** @returns {boolean} */
  isEnabled() {
    return this._enabled && !this._disposed;
  }

  /**
   * Enable or disable the half-resolution depth-aware SSAO pass.
   * Gracefully stays inactive when DepthTexture is unavailable.
   * @param {boolean} enabled
   */
  setSsaoEnabled(enabled) {
    if (this._disposed) return;
    this._ssaoEnabled = Boolean(enabled);
    if (this._compositeMat?.uniforms?.uSsaoStrength) {
      this._compositeMat.uniforms.uSsaoStrength.value =
        this._ssaoEnabled && this._hasDepthTexture ? this._ssaoStrength : 0.0;
    }
  }

  /**
   * Set SSAO occlusion blend strength, clamped to [0, 0.85].
   * @param {number} strength
   */
  setSsaoStrength(strength) {
    if (this._disposed) return;
    const s = Number(strength);
    this._ssaoStrength = Math.max(0, Math.min(0.85, Number.isFinite(s) ? s : 0));
    if (this._compositeMat?.uniforms?.uSsaoStrength) {
      this._compositeMat.uniforms.uSsaoStrength.value =
        this._ssaoEnabled && this._hasDepthTexture ? this._ssaoStrength : 0.0;
    }
  }

  /**
   * Set screen-space Aerial Perspective / Valley Haze strength, clamped to [0, 1].
   * Active on high/ultra; pass 0 to disable cleanly on low/medium.
   * @param {number} strength
   */
  setHazeStrength(strength) {
    if (this._disposed) return;
    const s = Number(strength);
    this._hazeStrength = Math.max(0.0, Math.min(1.0, Number.isFinite(s) ? s : 0.0));
    if (this._compositeMat?.uniforms?.uHazeStrength) {
      this._compositeMat.uniforms.uHazeStrength.value = this._hazeStrength;
    }
  }

  /**
   * Return current SSAO state and half-res target dimensions.
   * @returns {{ enabled: boolean, active: boolean, halfWidth: number, halfHeight: number, strength: number }}
   */
  getSsaoStats() {
    const { hw, hh } = this._getRenderTargetSizes();
    const active = Boolean(
      this._enabled &&
      !this._disposed &&
      this._ssaoEnabled &&
      this._hasDepthTexture &&
      this._ssaoTarget &&
      this._ssaoBlurTarget &&
      this._ssaoStrength > 0.001
    );
    return {
      enabled: this._ssaoEnabled,
      active,
      halfWidth: hw,
      halfHeight: hh,
      strength: this._ssaoStrength,
    };
  }

  /**
   * Enable or disable the Ultra graphics tier (default false).
   * When disabled, low/medium/high shader paths remain 100% identical.
   * @param {boolean} enabled
   */
  setUltraMode(enabled) {
    if (this._disposed) return;
    this._ultraMode = Boolean(enabled);
    const val = this._ultraMode ? 1.0 : 0.0;
    if (this._ssaoMat?.uniforms?.uUltraMode) {
      this._ssaoMat.uniforms.uUltraMode.value = val;
    }
    if (this._compositeMat?.uniforms?.uUltraMode) {
      this._compositeMat.uniforms.uUltraMode.value = val;
    }
  }

  /**
   * Update per-frame Ultra scene parameters (safe defaults if never called).
   * @param {object} [params]
   * @param {number} [params.sunScreenX] - Sun screen-space X in [0..1]
   * @param {number} [params.sunScreenY] - Sun screen-space Y in [0..1]
   * @param {number} [params.sunVisible] - Sun visibility factor [0..1]
   * @param {THREE.Vector3|number[]|{x:number,y:number,z:number}} [params.sunViewDir] - Sun direction in view space
   * @param {number} [params.dofStrength] - Far-field DoF strength [0..1] (0 during riding)
   */
  setUltraSceneParams({
    sunScreenX,
    sunScreenY,
    sunVisible,
    sunViewDir,
    dofStrength,
  } = {}) {
    if (this._disposed) return;

    if (Number.isFinite(sunScreenX)) {
      this._sunScreenPos.x = Math.max(-0.5, Math.min(1.5, Number(sunScreenX)));
    }
    if (Number.isFinite(sunScreenY)) {
      this._sunScreenPos.y = Math.max(-0.5, Math.min(1.5, Number(sunScreenY)));
    }
    if (Number.isFinite(sunVisible)) {
      this._sunVisible = Math.max(0.0, Math.min(1.0, Number(sunVisible)));
    }
    if (sunViewDir) {
      let x, y, z;
      if (Array.isArray(sunViewDir) && sunViewDir.length >= 3) {
        x = Number(sunViewDir[0]);
        y = Number(sunViewDir[1]);
        z = Number(sunViewDir[2]);
      } else if (typeof sunViewDir === 'object') {
        x = Number(sunViewDir.x);
        y = Number(sunViewDir.y);
        z = Number(sunViewDir.z);
      }
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        const lenSq = x * x + y * y + z * z;
        if (lenSq > 1e-6) {
          this._sunViewDir.set(x, y, z).normalize();
        }
      }
    }
    if (Number.isFinite(dofStrength)) {
      this._dofStrength = Math.max(0.0, Math.min(1.0, Number(dofStrength)));
    }

    if (this._ssaoMat?.uniforms?.uSunViewDir) {
      this._ssaoMat.uniforms.uSunViewDir.value.copy(this._sunViewDir);
    }
    if (this._compositeMat?.uniforms) {
      const cu = this._compositeMat.uniforms;
      if (cu.uSunScreenPos) cu.uSunScreenPos.value.copy(this._sunScreenPos);
      if (cu.uSunVisible) cu.uSunVisible.value = this._sunVisible;
      if (cu.uDofStrength) cu.uDofStrength.value = this._dofStrength;
    }
  }

  /**
   * Resize internal render targets to match viewport + DPR.
   * Zero-cost if not yet allocated.
   * @param {number} width
   * @param {number} height
   * @param {number} [dpr]
   */
  resize(width, height, dpr) {
    this._width = Math.max(1, Math.floor(width || 1));
    this._height = Math.max(1, Math.floor(height || 1));
    if (dpr !== undefined && dpr !== null) {
      this._dpr = Math.max(0.5, Math.min(3, Number(dpr) || 1));
    }

    if (!this._allocated || this._disposed) return;

    const { pw, ph, hw, hh, bw, bh, bw2, bh2, bw3, bh3 } = this._getRenderTargetSizes();
    this._sceneRT.setSize(pw, ph);
    if (this._ssaoTarget) this._ssaoTarget.setSize(hw, hh);
    if (this._ssaoBlurTarget) this._ssaoBlurTarget.setSize(hw, hh);
    this._bloomRTA.setSize(bw, bh);
    this._bloomRTB.setSize(bw, bh);
    this._bloomRTA2.setSize(bw2, bh2);
    this._bloomRTB2.setSize(bw2, bh2);
    this._bloomRTA3.setSize(bw3, bh3);
    this._bloomRTB3.setSize(bw3, bh3);
    if (this._ssaoMat) {
      this._ssaoMat.uniforms.uAspect.value = this._width / Math.max(1, this._height);
    }
    if (this._ssaoBlurMat) {
      this._ssaoBlurMat.uniforms.uTexelSize.value.set(1 / hw, 1 / hh);
    }
    this._extractMat.uniforms.uTexelSize.value.set(1 / pw, 1 / ph);
    this._blurMat.uniforms.uTexelSize.value.set(1 / bw, 1 / bh);
    this._compositeMat.uniforms.uRes.value.set(pw, ph);
    this._compositeMat.uniforms.uAspect.value = this._width / Math.max(1, this._height);
  }

  /**
   * Alias for resize(width, height, dpr).
   * @param {number} width
   * @param {number} height
   * @param {number} [dpr]
   */
  setSize(width, height, dpr) {
    this.resize(width, height, dpr);
  }

  /**
   * Trigger a crisp physical landing compression punch (distinct from crash impactPulse).
   * @param {number} [strength01=0.6] - Normalized pulse strength (0..1).
   */
  triggerLandingPulse(strength01 = 0.6) {
    if (this._disposed) return;
    const s = Math.max(0, Math.min(1, Number(strength01) || 0));
    if (s > this._landingPulseSmooth) {
      this._landingPulseSmooth = s;
    }
  }

  /**
   * Configure post-ACES split-tone shadow and highlight tint multipliers.
   * @param {number[]|{x?:number,y?:number,z?:number,r?:number,g?:number,b?:number}} shadowTint
   * @param {number[]|{x?:number,y?:number,z?:number,r?:number,g?:number,b?:number}} highlightTint
   */
  setSplitTone(shadowTint, highlightTint) {
    if (this._disposed) return;
    if (Array.isArray(shadowTint) && shadowTint.length >= 3) {
      this._shadowTint.set(
        Number(shadowTint[0]) || 0,
        Number(shadowTint[1]) || 0,
        Number(shadowTint[2]) || 0
      );
    } else if (shadowTint && typeof shadowTint === 'object') {
      const x = shadowTint.x ?? shadowTint.r;
      const y = shadowTint.y ?? shadowTint.g;
      const z = shadowTint.z ?? shadowTint.b;
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        this._shadowTint.set(x, y, z);
      }
    }
    if (Array.isArray(highlightTint) && highlightTint.length >= 3) {
      this._highlightTint.set(
        Number(highlightTint[0]) || 0,
        Number(highlightTint[1]) || 0,
        Number(highlightTint[2]) || 0
      );
    } else if (highlightTint && typeof highlightTint === 'object') {
      const x = highlightTint.x ?? highlightTint.r;
      const y = highlightTint.y ?? highlightTint.g;
      const z = highlightTint.z ?? highlightTint.b;
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        this._highlightTint.set(x, y, z);
      }
    }
    if (this._compositeMat?.uniforms) {
      if (this._compositeMat.uniforms.uShadowTint) {
        this._compositeMat.uniforms.uShadowTint.value.copy(this._shadowTint);
      }
      if (this._compositeMat.uniforms.uHighlightTint) {
        this._compositeMat.uniforms.uHighlightTint.value.copy(this._highlightTint);
      }
    }
  }

  /**
   * Render scene with or without the lightweight post-processing pipeline.
   * @param {THREE.Scene} scene
   * @param {THREE.Camera} camera
   * @param {object} [params]
   * @param {number} [params.speedKmh=0]
   * @param {boolean} [params.isFpv=false]
   * @param {number} [params.roostPulse=0]
   * @param {number} [params.impactPulse=0]
   * @param {number} [params.landingPulse=0]
   * @param {number} [params.dt]
   * @param {number} [params.bloomStrength]
   */
  render(scene, camera, params = {}) {
    const renderer = this._renderer;
    if (!renderer || this._disposed) return;

    // Clean zero-overhead passthrough when disabled
    if (!this._enabled) {
      renderer.render(scene, camera);
      return;
    }

    if (!this._allocated) {
      this._ensureResources();
    }

    // Smooth time & pulse decay
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let dt = Number(params.dt);
    if (!Number.isFinite(dt) || dt <= 0) {
      dt = this._lastNowMs > 0 ? Math.min(0.05, Math.max(0.001, (now - this._lastNowMs) * 0.001)) : 1 / 60;
    }
    this._lastNowMs = now;
    this._timeSec += dt;

    const rawRoost = Math.max(0, Math.min(1, Number(params.roostPulse) || 0));
    const rawImpact = Math.max(0, Math.min(1, Number(params.impactPulse) || 0));
    const rawLanding = Math.max(0, Math.min(1, Number(params.landingPulse) || 0));
    this._roostPulseSmooth = Math.max(rawRoost, this._roostPulseSmooth * Math.exp(-3.2 * dt));
    this._impactPulseSmooth = Math.max(rawImpact, this._impactPulseSmooth * Math.exp(-4.5 * dt));
    this._landingPulseSmooth = Math.max(rawLanding, this._landingPulseSmooth * Math.exp(-8.5 * dt));
    if (this._landingPulseSmooth < 0.001) this._landingPulseSmooth = 0;

    // Radial edge motion blur: 34 -> 72 km/h (tamed maxBlur to eliminate double-edge ghosting)
    const speedKmh = Math.max(0, Number(params.speedKmh) || 0);
    const speedT = Math.max(0, Math.min(1, (speedKmh - 34) / 38));
    const smoothSpeed = speedT * speedT * (3 - 2 * speedT);
    const maxBlur = params.isFpv ? 0.022 : 0.011;
    const motionBlur = smoothSpeed * maxBlur;

    // Subtle high-speed edge vignette: starts at 60 km/h, saturates smoothly around 95 km/h
    const hiSpeedT = Math.max(0, Math.min(1, (speedKmh - 60) / 35));
    const speed01 = hiSpeedT * hiSpeedT * (3 - 2 * hiSpeedT);

    const prevTarget = renderer.getRenderTarget();
    const prevToneMapping = renderer.toneMapping;
    const prevAutoClear = renderer.autoClear;

    let tmMode = 0;
    if (prevToneMapping === THREE.ACESFilmicToneMapping) tmMode = 3;
    else if (prevToneMapping === THREE.ReinhardToneMapping) tmMode = 2;
    else if (prevToneMapping === THREE.LinearToneMapping) tmMode = 1;

    const outSRGB = renderer.outputColorSpace === THREE.SRGBColorSpace ? 1 : 0;
    const { pw, ph, hw, hh, bw, bh, bw2, bh2, bw3, bh3 } = this._getRenderTargetSizes();
    const camNear = Math.max(1e-3, Number(camera?.near) || 0.1);
    const camFar = Math.max(camNear + 1.0, Number(camera?.far) || 1000.0);
    const ssaoActive = Boolean(
      this._ssaoEnabled &&
      this._hasDepthTexture &&
      this._ssaoTarget &&
      this._ssaoBlurTarget &&
      this._ssaoMat &&
      this._ssaoBlurMat &&
      this._ssaoStrength > 0.001
    );

    try {
      // Pass 1:
      //   - HalfFloat HDR path: NoToneMapping so sceneRT stores linear HDR; Pass 3 applies tone mapping.
      //   - 8-bit UnsignedByteType fallback: keep ACES/renderer tone mapping enabled in Pass 1
      //     to avoid pre-clipping HDR values > 1.0, and skip double tone-mapping in Pass 3.
      renderer.toneMapping = this._useHalfFloat ? THREE.NoToneMapping : prevToneMapping;
      renderer.autoClear = true;
      renderer.setRenderTarget(this._sceneRT);
      renderer.render(scene, camera);

      // Pass 1b/1c: Half-resolution depth-only SSAO + 5-tap depth-aware bilateral cross blur
      if (ssaoActive) {
        const depthCutoff = camFar > SSAO_MAX_DIST
          ? Math.min(0.99995, (camFar * (SSAO_MAX_DIST - camNear)) / (SSAO_MAX_DIST * (camFar - camNear)))
          : 0.99995;

        const aspect = this._width / Math.max(1, this._height);
        const fovRad = ((Number(camera?.fov) || 60) * Math.PI) / 180;
        const tanHalfY = Math.tan(Math.max(0.05, Math.min(Math.PI * 0.45, fovRad * 0.5)));
        this._tanHalfFov.set(tanHalfY * aspect, tanHalfY);

        const su = this._ssaoMat.uniforms;
        su.tDepth.value = this._depthTexture;
        su.uCameraNear.value = camNear;
        su.uCameraFar.value = camFar;
        su.uDepthCutoff.value = depthCutoff;
        su.uAspect.value = aspect;
        su.uUltraMode.value = this._ultraMode ? 1.0 : 0.0;
        su.uSunViewDir.value.copy(this._sunViewDir);
        su.uTanHalfFov.value.copy(this._tanHalfFov);
        renderer.setRenderTarget(this._ssaoTarget);
        renderer.render(this._ssaoScene, this._fsCamera);

        const sbu = this._ssaoBlurMat.uniforms;
        sbu.tSsao.value = this._ssaoTarget.texture;
        sbu.tDepth.value = this._depthTexture;
        sbu.uTexelSize.value.set(1 / hw, 1 / hh);
        sbu.uCameraNear.value = camNear;
        sbu.uCameraFar.value = camFar;
        sbu.uDepthCutoff.value = depthCutoff;
        renderer.setRenderTarget(this._ssaoBlurTarget);
        renderer.render(this._ssaoBlurScene, this._fsCamera);
      }

      // Pass 2a: Quarter-res Karis-weighted bright-pass extract (sceneRT -> bloomRTA)
      this._extractMat.uniforms.uTexelSize.value.set(1 / pw, 1 / ph);
      this._extractMat.uniforms.tDiffuse.value = this._sceneRT.texture;
      renderer.setRenderTarget(this._bloomRTA);
      renderer.render(this._extractScene, this._fsCamera);

      // Pass 2b: Quarter-res 5-tap separable Gaussian horizontal blur (bloomRTA -> bloomRTB)
      this._blurMat.uniforms.uTexelSize.value.set(1 / bw, 1 / bh);
      this._blurMat.uniforms.tDiffuse.value = this._bloomRTA.texture;
      this._blurMat.uniforms.uDirection.value.set(1.0, 0.0);
      renderer.setRenderTarget(this._bloomRTB);
      renderer.render(this._blurScene, this._fsCamera);

      // Pass 2c: Quarter-res 5-tap separable Gaussian vertical blur (bloomRTB -> bloomRTA)
      this._blurMat.uniforms.tDiffuse.value = this._bloomRTB.texture;
      this._blurMat.uniforms.uDirection.value.set(0.0, 1.0);
      renderer.setRenderTarget(this._bloomRTA);
      renderer.render(this._blurScene, this._fsCamera);

      // Pass 2d: Eighth-res mid Gaussian horizontal blur / downsample (bloomRTA -> bloomRTB2)
      this._blurMat.uniforms.uTexelSize.value.set(1 / bw, 1 / bh);
      this._blurMat.uniforms.tDiffuse.value = this._bloomRTA.texture;
      this._blurMat.uniforms.uDirection.value.set(1.0, 0.0);
      renderer.setRenderTarget(this._bloomRTB2);
      renderer.render(this._blurScene, this._fsCamera);

      // Pass 2e: Eighth-res mid Gaussian vertical blur (bloomRTB2 -> bloomRTA2)
      this._blurMat.uniforms.uTexelSize.value.set(1 / bw2, 1 / bh2);
      this._blurMat.uniforms.tDiffuse.value = this._bloomRTB2.texture;
      this._blurMat.uniforms.uDirection.value.set(0.0, 1.0);
      renderer.setRenderTarget(this._bloomRTA2);
      renderer.render(this._blurScene, this._fsCamera);

      // Pass 2f: Sixteenth-res wide Gaussian horizontal blur / downsample (bloomRTA2 -> bloomRTB3)
      this._blurMat.uniforms.uTexelSize.value.set(1 / bw2, 1 / bh2);
      this._blurMat.uniforms.tDiffuse.value = this._bloomRTA2.texture;
      this._blurMat.uniforms.uDirection.value.set(1.0, 0.0);
      renderer.setRenderTarget(this._bloomRTB3);
      renderer.render(this._blurScene, this._fsCamera);

      // Pass 2g: Sixteenth-res wide Gaussian vertical blur (bloomRTB3 -> bloomRTA3)
      this._blurMat.uniforms.uTexelSize.value.set(1 / bw3, 1 / bh3);
      this._blurMat.uniforms.tDiffuse.value = this._bloomRTB3.texture;
      this._blurMat.uniforms.uDirection.value.set(0.0, 1.0);
      renderer.setRenderTarget(this._bloomRTA3);
      renderer.render(this._blurScene, this._fsCamera);

      // Pass 3: Final composite fullscreen triangle -> prevTarget (screen)
      const cu = this._compositeMat.uniforms;
      cu.tScene.value = this._sceneRT.texture;
      cu.tDepth.value = this._hasDepthTexture && this._depthTexture ? this._depthTexture : this._whiteTexture;
      cu.tSsao.value = ssaoActive ? this._ssaoBlurTarget.texture : this._whiteTexture;
      cu.tBloom.value = this._bloomRTA.texture;
      cu.tBloomMid.value = this._bloomRTA2.texture;
      cu.tBloomWide.value = this._bloomRTA3.texture;
      cu.uCamNear.value = camNear;
      cu.uCamFar.value = camFar;
      cu.uHasDepth.value = this._hasDepthTexture ? 1.0 : 0.0;
      cu.uSsaoStrength.value = ssaoActive ? this._ssaoStrength : 0.0;
      cu.uBloomStrength.value = params.bloomStrength !== undefined
        ? Math.max(0, Number(params.bloomStrength) || 0)
        : this._bloomStrength;
      cu.uMotionBlur.value = motionBlur;
      cu.uRoostPulse.value = this._roostPulseSmooth;
      cu.uImpactPulse.value = this._impactPulseSmooth;
      cu.uLandingPulse.value = this._landingPulseSmooth;
      cu.uSpeed01.value = speed01;
      cu.uTime.value = this._timeSec;
      cu.uExposure.value = renderer.toneMappingExposure ?? 1.0;
      cu.uToneMappingMode.value = tmMode;
      cu.uOutputSRGB.value = outSRGB;
      cu.uSkipToneMap.value = this._useHalfFloat ? 0.0 : 1.0;
      cu.uUltraMode.value = this._ultraMode ? 1.0 : 0.0;
      cu.uSunScreenPos.value.copy(this._sunScreenPos);
      cu.uSunVisible.value = this._sunVisible;
      cu.uDofStrength.value = this._dofStrength;
      cu.uHazeStrength.value = this._hazeStrength;

      renderer.setRenderTarget(prevTarget);
      renderer.render(this._compositeScene, this._fsCamera);
    } finally {
      renderer.toneMapping = prevToneMapping;
      renderer.autoClear = prevAutoClear;
      if (renderer.getRenderTarget() !== prevTarget) {
        renderer.setRenderTarget(prevTarget);
      }
    }
  }

  /**
   * Release all allocated GPU render targets, geometries, and materials without
   * permanently marking the pipeline disposed (allows lazy re-allocation later).
   */
  _releaseResources() {
    if (this._sceneRT) {
      this._sceneRT.dispose();
      this._sceneRT = null;
    }
    if (this._depthTexture) {
      this._depthTexture.dispose();
      this._depthTexture = null;
    }
    if (this._whiteTexture) {
      this._whiteTexture.dispose();
      this._whiteTexture = null;
    }
    if (this._ssaoTarget) {
      this._ssaoTarget.dispose();
      this._ssaoTarget = null;
    }
    if (this._ssaoBlurTarget) {
      this._ssaoBlurTarget.dispose();
      this._ssaoBlurTarget = null;
    }
    if (this._bloomRTA) {
      this._bloomRTA.dispose();
      this._bloomRTA = null;
    }
    if (this._bloomRTB) {
      this._bloomRTB.dispose();
      this._bloomRTB = null;
    }
    if (this._bloomRTA2) {
      this._bloomRTA2.dispose();
      this._bloomRTA2 = null;
    }
    if (this._bloomRTB2) {
      this._bloomRTB2.dispose();
      this._bloomRTB2 = null;
    }
    if (this._bloomRTA3) {
      this._bloomRTA3.dispose();
      this._bloomRTA3 = null;
    }
    if (this._bloomRTB3) {
      this._bloomRTB3.dispose();
      this._bloomRTB3 = null;
    }
    if (this._fsGeo) {
      this._fsGeo.dispose();
      this._fsGeo = null;
    }
    if (this._ssaoMat) {
      this._ssaoMat.dispose();
      this._ssaoMat = null;
    }
    if (this._ssaoBlurMat) {
      this._ssaoBlurMat.dispose();
      this._ssaoBlurMat = null;
    }
    if (this._extractMat) {
      this._extractMat.dispose();
      this._extractMat = null;
    }
    if (this._blurMat) {
      this._blurMat.dispose();
      this._blurMat = null;
    }
    if (this._compositeMat) {
      this._compositeMat.dispose();
      this._compositeMat = null;
    }

    this._hasDepthTexture = false;
    this._fsCamera = null;
    this._ssaoScene = null;
    this._ssaoBlurScene = null;
    this._extractScene = null;
    this._blurScene = null;
    this._compositeScene = null;
    this._allocated = false;
  }

  /**
   * Zero transient impact/roost/landing pulse smoothers on mode/run transitions.
   */
  reset() {
    this._roostPulseSmooth = 0;
    this._impactPulseSmooth = 0;
    this._landingPulseSmooth = 0;
  }

  /**
   * Release all GPU render targets, geometries, and materials.
   */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._enabled = false;
    this._releaseResources();
  }
}
