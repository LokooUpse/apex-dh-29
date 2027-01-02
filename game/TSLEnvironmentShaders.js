// ═══════════════════════════════════════════════════════════════════════════════
// APEX DH-29 // TSLEnvironmentShaders — Native WebGPU + WebGL2 Node Shaders
// Drop-in TSL replacements for environment ShaderMaterials:
//   - Alpine Sky Dome + fBM Golden Hour Clouds
//   - Valley Mist Ring & Drifting Valley Mist Ribbons
//   - Volumetric 3D Cloud Puffs
//   - Alpine Stream Ribbon & Waterfall Cascade
//   - Drifting Cloud Shadow Overlay & Golden-Hour Volumetric Sunbeams
//   - Sawdust / Grit Bridge Planks Particles
// All materials attach `.uniforms` with matching keys so existing update() loops
// write `.uniforms.uX.value` seamlessly on both Node/WebGPU and Legacy WebGL.
// ═══════════════════════════════════════════════════════════════════════════════

import * as THREE from 'three';
import { getTSLModules, createTSLNoiseHelpers } from './TSLMaterialUtils.js';

// ---------------------------------------------------------------------------
// 1. Golden-Hour Alpine Sky Dome + Procedural fBM Clouds
// ---------------------------------------------------------------------------
export function createAlpineSkyDomeTSL(skyPal, sunVec) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { MeshBasicNodeMaterial } = mods.webgpuMod;
  const { tslMod } = mods;
  const {
    uniform, positionLocal, normalize, clamp, mix, smoothstep,
    dot, max, pow, vec2, vec3, float, exp, abs
  } = tslMod;
  const { fbm3 } = createTSLNoiseHelpers(tslMod);

  const zenithColor = uniform(new THREE.Color(skyPal.zenithColor));
  const midColor = uniform(new THREE.Color(skyPal.midColor));
  const horizonColor = uniform(new THREE.Color(skyPal.horizonColor));
  const antiSunColor = uniform(new THREE.Color(skyPal.antiSunColor));
  const groundColor = uniform(new THREE.Color(skyPal.groundColor));
  const uBandTint = uniform(new THREE.Vector3(skyPal.bandTint[0], skyPal.bandTint[1], skyPal.bandTint[2]));
  const uBandStrength = uniform(skyPal.bandStrength ?? 1.0);
  const uMieWideTint = uniform(new THREE.Vector3(skyPal.mieWideTint[0], skyPal.mieWideTint[1], skyPal.mieWideTint[2]));
  const uMieMidTint = uniform(new THREE.Vector3(skyPal.mieMidTint[0], skyPal.mieMidTint[1], skyPal.mieMidTint[2]));
  const uMieTightTint = uniform(new THREE.Vector3(skyPal.mieTightTint[0], skyPal.mieTightTint[1], skyPal.mieTightTint[2]));
  const uSunDiscTint = uniform(new THREE.Vector3(skyPal.sunDiscTint[0], skyPal.sunDiscTint[1], skyPal.sunDiscTint[2]));
  const sunDir = uniform(sunVec.clone().normalize());
  const uTime = uniform(0.0);
  const uCloudTime = uniform(0.0);
  const uUltraMode = uniform(0.0);

  const dir = normalize(positionLocal);
  const y = dir.y;
  const h = clamp(y, 0.0, 1.0);
  const sunN = normalize(sunDir);
  const sunDot = max(dot(dir, sunN), 0.0);
  const sunAzimuthAlign = clamp(dot(normalize(vec2(dir.x, dir.z).add(vec2(1e-5, 0.0))), normalize(vec2(sunN.x, sunN.z).add(vec2(1e-5, 0.0)))), -1.0, 1.0);
  const antiSunMix = smoothstep(0.25, -0.75, sunAzimuthAlign);

  // Horizon -> mid -> zenith gradient with rich Golden-Hour sunset warmth & deep alpine indigo zenith
  const horizCol = mix(horizonColor, antiSunColor, antiSunMix.mul(0.54));
  const lowGrad = mix(horizCol, midColor, smoothstep(0.0, 0.26, h));
  let skyCol = mix(lowGrad, zenithColor, smoothstep(0.16, 0.76, h));

  // Warm golden-hour sunset peach/amber horizon band
  const band = exp(abs(y.sub(0.02)).mul(-7.5)).mul(uBandStrength).mul(float(0.62).add(max(sunAzimuthAlign, 0.0).mul(0.48)));
  skyCol = skyCol.add(uBandTint.mul(band).mul(0.52));

  // Multi-layer Mie sun corona + crisp sun disc (balanced so ACES preserves rich sunset peach)
  const mieWide = pow(sunDot, 4.0).mul(0.22);
  const mieMid = pow(sunDot, 18.0).mul(0.38);
  const mieTight = pow(sunDot, 80.0).mul(0.58);
  const sunDisc = smoothstep(0.9982, 0.9995, sunDot).mul(1.45);
  const aboveHorizon = smoothstep(-0.04, 0.06, y);

  skyCol = skyCol
    .add(uMieWideTint.mul(mieWide).mul(aboveHorizon))
    .add(uMieMidTint.mul(mieMid).mul(aboveHorizon))
    .add(uMieTightTint.mul(mieTight).mul(aboveHorizon))
    .add(uSunDiscTint.mul(sunDisc).mul(aboveHorizon));

  // Procedural drifting Golden-Hour fBM clouds (subtle warm-rose backlit wisps)
  const cloudPlane = dir.xz.div(max(h.add(0.16), 0.16));
  const drift = vec2(uCloudTime.mul(0.022), uCloudTime.mul(0.008));
  const c1 = fbm3(cloudPlane.mul(0.85).add(drift));
  const c2 = fbm3(cloudPlane.mul(1.95).sub(drift.mul(0.65)).add(vec2(5.2, 11.7)));
  const cloudDensity = smoothstep(0.50, 0.80, c1.mul(0.68).add(c2.mul(0.32)));
  const cloudElevMask = smoothstep(0.08, 0.28, h).mul(smoothstep(0.95, 0.45, h));
  const cloudAlpha = cloudDensity.mul(cloudElevMask).mul(mix(0.34, 0.48, uUltraMode));

  const cloudShadow = mix(midColor, antiSunColor, 0.55).mul(0.80);
  const cloudLit = mix(horizonColor.mul(1.05), vec3(1.0, 0.86, 0.66), pow(sunDot, 2.2));
  const cloudColor = mix(cloudShadow, cloudLit, smoothstep(0.28, 0.85, c1.add(pow(sunDot, 3.0).mul(0.45))));
  skyCol = mix(skyCol, cloudColor, cloudAlpha);

  // Below-horizon ground hemisphere blend
  const groundMask = smoothstep(0.02, -0.14, y);
  skyCol = mix(skyCol, groundColor, groundMask);

  const mat = new MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthTest: true,
    depthWrite: false,
    fog: false
  });
  mat.colorNode = skyCol;
  mat.uniforms = {
    zenithColor,
    midColor,
    horizonColor,
    antiSunColor,
    groundColor,
    uBandTint,
    uBandStrength,
    uMieWideTint,
    uMieMidTint,
    uMieTightTint,
    uSunDiscTint,
    sunDir,
    uTime,
    uCloudTime,
    uUltraMode
  };
  return mat;
}

// ---------------------------------------------------------------------------
// 2. Valley Mist Ring (Single Cylinder Band)
// ---------------------------------------------------------------------------
export function createValleyMistRingTSL(atmospherePreset, sunDir) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { MeshBasicNodeMaterial } = mods.webgpuMod;
  const {
    uniform, uv, positionWorld, cameraPosition, normalize,
    clamp, mix, smoothstep, dot, pow, sin, cos, vec2, float
  } = mods.tslMod;

  const uMistWarmColor = uniform(new THREE.Color(atmospherePreset.mistWarm));
  const uMistCoolColor = uniform(new THREE.Color(atmospherePreset.mistCool));
  const uSunDir = uniform(new THREE.Vector3(sunDir.x, sunDir.y, sunDir.z).normalize());
  const uPeakOpacity = uniform(atmospherePreset.mistPeakOpacity ?? 0.25);

  const vUv = uv();
  const verticalFade = smoothstep(0.0, 0.35, vUv.y).mul(smoothstep(1.0, 0.55, vUv.y));
  const theta = vUv.x.mul(6.28318530718);
  const wisp = float(0.84).add(
    sin(theta.mul(3.0).add(0.7)).mul(cos(theta.mul(2.0).sub(0.4))).mul(0.7)
      .add(sin(theta.mul(7.0).sub(1.2)).mul(0.3))
      .mul(0.16)
  );

  const d = positionWorld.sub(cameraPosition);
  const dirXZ = normalize(vec2(d.x, d.z).add(vec2(1e-5, 0.0)));
  const sunXZ = normalize(vec2(uSunDir.x, uSunDir.z).add(vec2(1e-5, 0.0)));
  const sunAlign = pow(clamp(dot(dirXZ, sunXZ), 0.0, 1.0), 2.4);

  const warmFactor = clamp(sunAlign.mul(0.78).add(smoothstep(0.25, 0.82, vUv.y).mul(0.32)), 0.0, 1.0);
  const col = mix(uMistCoolColor, uMistWarmColor, warmFactor);
  const alpha = verticalFade.mul(wisp).mul(uPeakOpacity).mul(float(0.90).add(sunAlign.mul(0.22)));

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide
  });
  mat.colorNode = col;
  mat.opacityNode = alpha;
  mat.uniforms = { uMistWarmColor, uMistCoolColor, uSunDir, uPeakOpacity };
  return mat;
}

// ---------------------------------------------------------------------------
// 3. Layered Drifting Valley Mist Ribbons
// ---------------------------------------------------------------------------
export function createValleyMistRibbonTSL(atmospherePreset, shadowCoolColor, sunDir, spec) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { MeshBasicNodeMaterial } = mods.webgpuMod;
  const {
    uniform, uv, positionWorld, cameraPosition, normalize, length,
    clamp, mix, smoothstep, dot, pow, sin, cos, vec2, float
  } = mods.tslMod;

  const uMistWarmColor = uniform(new THREE.Color(atmospherePreset.mistWarm));
  const uMistCoolColor = uniform(shadowCoolColor.clone());
  const uSunDir = uniform(new THREE.Vector3(sunDir.x, sunDir.y, sunDir.z).normalize());
  const uPeakOpacity = uniform(spec.opacity);
  const uQualityScale = uniform(1.0);
  const uTime = uniform(0.0);
  const uDriftSpeed = uniform(spec.driftSpeed);
  const uPhase = uniform(spec.phase);
  const uFreqA = uniform(spec.freqA);
  const uFreqB = uniform(spec.freqB);

  const vUv = uv();
  const hRaw = smoothstep(0.0, 0.34, vUv.y).mul(smoothstep(1.0, 0.40, vUv.y));
  const hFade = hRaw.mul(hRaw.mul(0.35).add(0.65));

  const theta = vUv.x.mul(6.28318530718);
  const tA = uTime.mul(uDriftSpeed).add(uPhase);
  const tB = uTime.mul(uDriftSpeed.mul(-0.63)).add(uPhase.mul(1.7));
  const wispA = float(0.5).add(sin(theta.mul(uFreqA).add(tA).add(vUv.y.mul(2.2))).mul(0.5));
  const wispB = float(0.5).add(cos(theta.mul(uFreqB).add(tB).sub(vUv.y.mul(1.5))).mul(0.5));
  const wispC = float(0.5).add(sin(theta.mul(uFreqA.add(uFreqB).mul(0.5)).add(tA.mul(0.45))).mul(0.5));
  const wisp = mix(0.42, 1.0, wispA.mul(0.50).add(wispB.mul(0.32)).add(wispC.mul(0.18)));

  const d = positionWorld.sub(cameraPosition);
  const camDist = length(d);
  const distFade = smoothstep(90.0, 260.0, camDist);

  const dirXZ = normalize(vec2(d.x, d.z).add(vec2(1e-5, 0.0)));
  const sunXZ = normalize(vec2(uSunDir.x, uSunDir.z).add(vec2(1e-5, 0.0)));
  const sunAlign = clamp(dot(dirXZ, sunXZ), 0.0, 1.0);
  const sunScatter = pow(sunAlign, 1.9);
  const crestLift = smoothstep(0.22, 0.85, vUv.y);
  const col = mix(uMistCoolColor, uMistWarmColor, clamp(sunScatter.mul(0.82).add(crestLift.mul(0.24).mul(sunAlign)), 0.0, 0.94));
  const alpha = clamp(hFade.mul(wisp).mul(distFade).mul(uPeakOpacity).mul(uQualityScale).mul(float(0.86).add(sunScatter.mul(0.30))), 0.0, 0.65);

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide
  });
  mat.colorNode = col;
  mat.opacityNode = alpha;
  mat.uniforms = {
    uMistWarmColor, uMistCoolColor, uSunDir, uPeakOpacity,
    uQualityScale, uTime, uDriftSpeed, uPhase, uFreqA, uFreqB
  };
  return mat;
}

// ---------------------------------------------------------------------------
// 4. 3D Volumetric Cloud Puffs (Disabled by default, kept WebGPU-safe)
// ---------------------------------------------------------------------------
export function createAlpineCloudsTSL(cloudPal, sunDir) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { MeshBasicNodeMaterial } = mods.webgpuMod;
  const {
    uniform, normalWorld, positionWorld, positionLocal, cameraPosition,
    normalize, length, dot, max, pow, mix, smoothstep, float
  } = mods.tslMod;

  const uSunDir = uniform(new THREE.Vector3(sunDir.x, sunDir.y, sunDir.z).normalize());
  const uTopColor = uniform(new THREE.Color(cloudPal.topColor));
  const uRimColor = uniform(new THREE.Color(cloudPal.rimColor));
  const uShadowColor = uniform(new THREE.Color(cloudPal.shadowColor));
  const uMidColor = uniform(new THREE.Color(cloudPal.midColor));
  const uHazeColor = uniform(new THREE.Color(cloudPal.hazeColor));
  const uWarmHazeColor = uniform(new THREE.Color(cloudPal.warmHazeColor));

  const N = normalize(normalWorld);
  const L = normalize(uSunDir);
  const V = normalize(cameraPosition.sub(positionWorld));
  const viewDirOut = V.negate();

  const nDotL = dot(N, L);
  const wrapLit = smoothstep(-0.35, 0.85, nDotL);
  const heightGrad = smoothstep(-0.45, 0.72, positionLocal.y.mul(0.65).add(N.y.mul(0.55)));

  let baseCol = mix(uShadowColor, uMidColor, smoothstep(0.05, 0.58, heightGrad.mul(0.7).add(wrapLit.mul(0.3))));
  baseCol = mix(baseCol, uTopColor, smoothstep(0.38, 0.92, wrapLit.mul(0.68).add(heightGrad.mul(0.32))));

  const fresnel = pow(float(1.0).sub(max(dot(N, V), 0.0)), 2.4);
  const sunForward = pow(max(dot(viewDirOut, L), 0.0), 2.5);
  const rimLit = fresnel.mul(float(0.45).add(smoothstep(-0.15, 0.75, nDotL).mul(0.55)));
  baseCol = baseCol.add(uRimColor.mul(rimLit.mul(0.48).add(sunForward.mul(fresnel).mul(0.42))));

  const dist = length(cameraPosition.sub(positionWorld));
  const distFade = smoothstep(420.0, 1080.0, dist).mul(0.42);
  const hazeTarget = mix(uHazeColor, uWarmHazeColor, pow(max(dot(viewDirOut, L), 0.0), 2.0).mul(0.65));

  const mat = new MeshBasicNodeMaterial({
    side: THREE.FrontSide,
    depthWrite: true,
    fog: false
  });
  mat.colorNode = mix(baseCol, hazeTarget, distFade);
  mat.uniforms = { uSunDir, uTopColor, uRimColor, uShadowColor, uMidColor, uHazeColor, uWarmHazeColor };
  return mat;
}

// ---------------------------------------------------------------------------
// 5. Alpine Stream Ribbon & Waterfall Cascade (v49/AlpineStreamWaterVFX.js)
// ---------------------------------------------------------------------------
export function createAlpineStreamTSL({ flowSpeed, length: lenVal, width: widVal, qualityLevel, sunDir }) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { MeshBasicNodeMaterial } = mods.webgpuMod;
  const { tslMod } = mods;
  const {
    uniform, attribute, uv, positionLocal, positionWorld, cameraPosition,
    normalize, dot, max, min, abs, pow, exp, mix, smoothstep, clamp, sin, cos, vec2, vec3, float
  } = tslMod;
  const { vnoise } = createTSLNoiseHelpers(tslMod);

  const uTime = uniform(0.0);
  const uFlowSpeed = uniform(flowSpeed);
  const uLength = uniform(lenVal);
  const uWidth = uniform(widVal);
  const uQuality = uniform(qualityLevel);
  const uSunDir = uniform(sunDir.clone().normalize());

  const aDepth = attribute('aDepth', 'float');
  const aFlowSpeed = attribute('aFlowSpeed', 'float');
  const aBankEdge = attribute('aBankEdge', 'float');
  const aCascade = attribute('aCascade', 'float');

  const vUv = uv();
  const flowT = uTime.mul(uFlowSpeed).mul(aFlowSpeed.add(0.45));

  // Subtle surface ripple displacement
  const wave = sin(vUv.y.mul(26.0).sub(flowT.mul(5.2))).mul(0.022)
    .add(cos(vUv.x.mul(14.0).add(flowT.mul(3.1))).mul(0.014));
  const displacedPos = vec3(positionLocal.x, positionLocal.y.add(wave.mul(float(1.0).sub(aBankEdge.mul(0.7)))), positionLocal.z);

  // Dual-layer flowing water heightfield + finite-difference physical normals
  const sampleH = (uPos, vPos) => {
    const q1 = vec2(uPos.mul(5.5), vPos.mul(16.0).sub(flowT.mul(2.1)));
    const q2 = vec2(uPos.mul(11.5).add(1.7), vPos.mul(29.0).sub(flowT.mul(3.5)));
    return vnoise(q1).mul(0.58).add(vnoise(q2).mul(0.42));
  };

  const eps = float(0.012);
  const hC = sampleH(vUv.x, vUv.y);
  const hX = sampleH(vUv.x.add(eps), vUv.y);
  const hY = sampleH(vUv.x, vUv.y.add(eps));
  const dHx = hX.sub(hC).mul(5.2);
  const dHy = hY.sub(hC).mul(4.8);
  const N = normalize(vec3(dHx.negate(), float(1.0), dHy.negate()));

  // Beer-Lambert glacial turquoise-emerald absorption + riverbed pebble caustics
  const pCaust1 = vec2(vUv.x.mul(9.0).add(hC.mul(0.35)), vUv.y.mul(22.0).sub(flowT.mul(1.8)));
  const pCaust2 = vec2(vUv.x.mul(13.0).sub(hC.mul(0.28)), vUv.y.mul(31.0).sub(flowT.mul(2.7)));
  const cWeb = float(1.0).sub(abs(vnoise(pCaust1).sub(vnoise(pCaust2))));
  const caustics = pow(max(cWeb, float(0.0001)), float(5.5)).mul(float(1.0).sub(clamp(aDepth.mul(1.15), 0.0, 0.92)));

  const pebbleBed = vec3(0.30, 0.36, 0.34).add(vec3(0.46, 0.52, 0.44).mul(caustics.mul(0.65)));
  const shallowCol = vec3(0.18, 0.54, 0.58);
  const deepCol = vec3(0.04, 0.18, 0.27);
  const absorb = float(1.0).sub(exp(aDepth.mul(-2.35)));
  let col = mix(pebbleBed, mix(shallowCol, deepCol, clamp(aDepth.mul(1.2), 0.0, 1.0)), clamp(absorb.mul(0.86).add(0.14), 0.0, 1.0));

  // Physical reflection vector R = reflect(-V, N) = 2*(N.V)*N - V
  const V = normalize(cameraPosition.sub(positionWorld));
  const L = normalize(uSunDir);
  const H = normalize(L.add(V));
  const nDotV = clamp(dot(N, V), 0.0, 1.0);
  const R = normalize(N.mul(nDotV.mul(2.0)).sub(V));

  // Procedural golden-hour alpine environment reflection: sky gradient + sun corona + spruce/peak horizon
  const rY = clamp(R.y, 0.0, 1.0);
  const zenithCol = vec3(0.15, 0.34, 0.64);
  const midSkyCol = vec3(0.56, 0.68, 0.85);
  const horizonCol = vec3(1.00, 0.78, 0.52);
  let envRefl = mix(horizonCol, midSkyCol, smoothstep(0.0, 0.32, rY));
  envRefl = mix(envRefl, zenithCol, smoothstep(0.28, 0.88, rY));

  // Alpine ridge & spruce tree canopy reflection near the horizon band
  const ridgeWave = sin(R.x.mul(9.0).add(R.z.mul(5.5))).mul(0.065)
    .add(cos(R.x.mul(21.0).sub(R.z.mul(14.0))).mul(0.030))
    .add(0.14);
  const treeMask = float(1.0).sub(smoothstep(ridgeWave.sub(0.03), ridgeWave.add(0.04), rY));
  const spruceRefl = mix(vec3(0.07, 0.14, 0.10), vec3(0.22, 0.28, 0.24), smoothstep(0.0, 0.16, rY));
  envRefl = mix(envRefl, spruceRefl, treeMask.mul(0.76));

  // Reflected golden sun corona & crisp disc
  const rDotL = max(dot(R, L), float(0.0001));
  const sunCorona = pow(rDotL, float(18.0)).mul(0.45).add(pow(rDotL, float(220.0)).mul(2.2));
  envRefl = envRefl.add(vec3(1.05, 0.86, 0.58).mul(sunCorona));

  // Physical Schlick Fresnel (F0 = 0.04 for water)
  const fresnelBase = max(float(1.0).sub(nDotV), float(0.0001));
  const fresnel = float(0.04).add(float(0.96).mul(pow(fresnelBase, float(5.0))));
  col = mix(col, envRefl, clamp(fresnel.mul(0.92), 0.04, 0.88));

  // Tight golden-hour micro-wave specular sparkles
  const nDotH = max(dot(N, H), float(0.0001));
  const spec = pow(nDotH, float(96.0)).mul(1.55).add(pow(nDotH, float(18.0)).mul(0.16));
  col = col.add(vec3(1.02, 0.88, 0.66).mul(spec));

  // Bridge underpass shadow band (vUv.y ~ 0.53)
  const bridgeBand = float(1.0).sub(smoothstep(0.03, 0.11, abs(vUv.y.sub(0.53))));
  col = col.mul(float(1.0).sub(bridgeBand.mul(0.38)));

  // Aerated whitewater foam along banks, rapids, and cascade lip
  const bankFoam = smoothstep(0.48, 0.90, aBankEdge.add(hC.sub(0.45).mul(0.52)));
  const rapidFoam = smoothstep(0.56, 0.88, hC.add(aCascade.mul(0.52)));
  const foamMask = clamp(bankFoam.mul(0.65).add(rapidFoam.mul(0.85)), 0.0, 1.0);
  col = mix(col, vec3(0.95, 0.97, 0.99), foamMask.mul(0.86));

  const edgeFade = float(1.0).sub(smoothstep(0.82, 1.0, aBankEdge));
  const alpha = clamp(mix(0.64, 0.94, aDepth).add(foamMask.mul(0.28)).mul(edgeFade), 0.0, 0.96);

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  mat.positionNode = displacedPos;
  mat.colorNode = col;
  mat.opacityNode = alpha;
  mat.uniforms = { uTime, uFlowSpeed, uLength, uWidth, uQuality, uSunDir };
  return mat;
}
export function createAlpineCascadeTSL({ flowSpeed, qualityLevel, sunDir }) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { MeshBasicNodeMaterial } = mods.webgpuMod;
  const { tslMod } = mods;
  const {
    uniform, attribute, uv, mix, smoothstep, clamp, vec2, vec3, float
  } = tslMod;
  const { vnoise } = createTSLNoiseHelpers(tslMod);

  const uTime = uniform(0.0);
  const uFlowSpeed = uniform(flowSpeed);
  const uQuality = uniform(qualityLevel);
  const uSunDir = uniform(sunDir.clone().normalize());
  const aEdge = attribute('aEdge', 'float');

  const vUv = uv();
  const fallT = uTime.mul(uFlowSpeed).mul(3.2);
  const n1 = vnoise(vec2(vUv.x.mul(7.0), vUv.y.mul(10.0).add(fallT)));
  const n2 = vnoise(vec2(vUv.x.mul(15.0).add(3.1), vUv.y.mul(18.0).add(fallT.mul(1.65))));
  const streak = n1.mul(0.55).add(n2.mul(0.45));

  const col = mix(vec3(0.58, 0.78, 0.85), vec3(0.98, 0.96, 0.93), smoothstep(0.32, 0.78, streak));
  const edgeMask = float(1.0).sub(smoothstep(0.70, 1.0, aEdge));
  const vertMask = smoothstep(0.0, 0.14, vUv.y).mul(smoothstep(1.0, 0.84, vUv.y));
  const alpha = clamp(edgeMask.mul(vertMask).mul(float(0.45).add(streak.mul(0.55))), 0.0, 0.92);

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  mat.colorNode = col;
  mat.opacityNode = alpha;
  mat.uniforms = { uTime, uFlowSpeed, uQuality, uSunDir };
  return mat;
}

// ---------------------------------------------------------------------------
// 6. Cloud Shadow Overlay & Volumetric Golden-Hour Sunbeams
// ---------------------------------------------------------------------------
export function createCloudShadowOverlayTSL(sharedUniforms, options = {}) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { MeshBasicNodeMaterial } = mods.webgpuMod;
  const { tslMod } = mods;
  const {
    uniform, uv, positionWorld, smoothstep, clamp, vec2, float, abs
  } = tslMod;
  const { fbm3 } = createTSLNoiseHelpers(tslMod);

  const uCloudTime = uniform(sharedUniforms?.uCloudTime?.value ?? 0.0);
  const uCloudSpeed = uniform(sharedUniforms?.uCloudSpeed?.value ?? 1.0);
  const uCloudScale = uniform(sharedUniforms?.uCloudScale?.value ?? 0.012);
  const uCloudCoverage = uniform(sharedUniforms?.uCloudCoverage?.value ?? 0.52);
  const uCloudStrength = uniform(sharedUniforms?.uCloudStrength?.value ?? 0.24);
  const uCloudWindX = uniform(sharedUniforms?.uCloudWindX?.value ?? 0.8);
  const uCloudWindZ = uniform(sharedUniforms?.uCloudWindZ?.value ?? 0.35);
  const uShadowColor = uniform(new THREE.Color(options.shadowColor !== undefined ? options.shadowColor : 0x16243d));
  const uOverlayOpacity = uniform(options.overlayOpacity !== undefined ? options.overlayOpacity : 0.88);
  const uEdgeFeather = uniform(options.edgeFeather !== undefined ? options.edgeFeather : 0.28);

  const vUv = uv();
  const drift = vec2(uCloudWindX, uCloudWindZ).mul(uCloudTime.mul(uCloudSpeed).mul(0.06));
  const n = fbm3(positionWorld.xz.mul(uCloudScale).add(drift));
  const cloudMask = smoothstep(float(1.0).sub(uCloudCoverage).sub(0.18), float(1.0).sub(uCloudCoverage).add(0.22), n);

  const edgeX = float(1.0).sub(smoothstep(float(0.5).sub(uEdgeFeather), 0.5, abs(vUv.x.sub(0.5))));
  const edgeY = float(1.0).sub(smoothstep(float(0.5).sub(uEdgeFeather), 0.5, abs(vUv.y.sub(0.5))));
  const alpha = clamp(cloudMask.mul(uCloudStrength).mul(uOverlayOpacity).mul(edgeX).mul(edgeY), 0.0, 0.55);

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    side: THREE.FrontSide
  });
  mat.colorNode = uShadowColor;
  mat.opacityNode = alpha;
  mat.uniforms = {
    uCloudTime, uCloudSpeed, uCloudScale, uCloudCoverage, uCloudStrength,
    uCloudWindX, uCloudWindZ, uShadowColor, uOverlayOpacity, uEdgeFeather
  };
  return mat;
}

export function createSunbeamShaftTSL(spec, currentPreset, colorTop, colorBottom) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { MeshBasicNodeMaterial } = mods.webgpuMod;
  const {
    uniform, uv, normalWorld, positionWorld, cameraPosition,
    normalize, dot, abs, pow, mix, smoothstep, sin, clamp, float
  } = mods.tslMod;

  const uTime = uniform(0.0);
  const uPhase = uniform(spec.phase);
  const uOpacity = uniform(spec.opacity * currentPreset.beamIntensity);
  const uCloudFactor = uniform(0.0);
  const uColorTop = uniform(colorTop.clone());
  const uColorBottom = uniform(colorBottom.clone());

  const vUv = uv();
  const N = normalize(normalWorld);
  const V = normalize(cameraPosition.sub(positionWorld));
  const facing = pow(clamp(abs(dot(N, V)), 0.0, 1.0), 1.65);

  const vFade = smoothstep(0.0, 0.28, vUv.y).mul(smoothstep(1.0, 0.52, vUv.y));
  const shimmer = float(0.82).add(sin(uTime.mul(0.75).add(uPhase).add(vUv.x.mul(12.566))).mul(0.18));
  const col = mix(uColorBottom, uColorTop, vUv.y);
  const alpha = clamp(facing.mul(vFade).mul(shimmer).mul(uOpacity).mul(float(1.0).sub(uCloudFactor.mul(0.65))), 0.0, 0.45);

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide
  });
  mat.colorNode = col;
  mat.opacityNode = alpha;
  mat.uniforms = { uTime, uPhase, uOpacity, uCloudFactor, uColorTop, uColorBottom };
  return mat;
}

// ---------------------------------------------------------------------------
// 7. Bridge Planks Sawdust / Grit Particles (Instanced Billboard SpriteNodeMaterial)
// ---------------------------------------------------------------------------
export function createSawdustParticleTSL(dustTex) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { SpriteNodeMaterial } = mods.webgpuMod;
  const {
    attribute, uv, texture, length, smoothstep, float, vec3
  } = mods.tslMod;

  const aPos = attribute('aPos', 'vec3');
  const aCol = attribute('aCol', 'vec3');
  const aSize = attribute('aSize', 'float');
  const aAlpha = attribute('aAlpha', 'float');

  const vUv = uv();
  let shapeAlpha;
  let texRGB = vec3(1.0, 1.0, 1.0);
  if (dustTex) {
    const s = texture(dustTex, vUv);
    shapeAlpha = s.a;
    texRGB = s.rgb;
  } else {
    shapeAlpha = smoothstep(0.5, 0.12, length(vUv.sub(0.5)));
  }

  const mat = new SpriteNodeMaterial({
    transparent: true,
    depthWrite: false,
    alphaTest: 0.004
  });
  mat.positionNode = aPos;
  mat.scaleNode = aSize.mul(0.55);
  mat.colorNode = aCol.mul(texRGB).mul(1.18);
  mat.opacityNode = shapeAlpha.mul(aAlpha);
  return mat;
}


// ---------------------------------------------------------------------------
// 8. Distant Alpine Mountain Peaks (Aerial Perspective + Snow + Valley Mist)
// ---------------------------------------------------------------------------
export function createAlpinePeaksTSL({
  detailTexture,
  bumpTexture,
  bumpScale,
  roughness,
  envMapIntensity,
  hazeConfig,
  sunDir
}) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { MeshStandardNodeMaterial } = mods.webgpuMod;
  const { tslMod } = mods;
  const {
    uniform, attribute, uv, texture, vertexColor,
    positionLocal, positionWorld, normalWorldGeometry, cameraPosition,
    normalize, length, dot, cross, dFdx, dFdy, select,
    max, abs, pow, mix, smoothstep, clamp, sin, vec2, vec3, float
  } = tslMod;
  const { fbm3 } = createTSLNoiseHelpers(tslMod);

  const uHazeColor = uniform(new THREE.Color(hazeConfig.hazeColor));
  const uWarmHaze = uniform(new THREE.Color(hazeConfig.warmColor));
  const uValleyCool = uniform(new THREE.Color(hazeConfig.mistCool));
  const uValleyWarm = uniform(new THREE.Color(hazeConfig.mistWarm));
  const uSunDir = uniform(new THREE.Vector3(sunDir.x, sunDir.y, sunDir.z).normalize());
  const uSnowBase = uniform(new THREE.Vector3(hazeConfig.snowBase[0], hazeConfig.snowBase[1], hazeConfig.snowBase[2]));
  const uSnowParams = uniform(new THREE.Vector2(hazeConfig.snowThresh ?? 0.40, hazeConfig.sunBoost ?? 0.30));
  const uValleyParams = uniform(new THREE.Vector3(
    hazeConfig.valleyFogBase ?? 0.0,
    hazeConfig.valleyFogHeight ?? 140.0,
    hazeConfig.valleyFogMax ?? 0.65
  ));
  const uRimStrength = uniform(hazeConfig.rimStrength ?? 1.25);

  const aSnowMask = attribute('aSnowMask', 'float');
  const vCol = vertexColor().rgb;
  const baseTex = detailTexture ? texture(detailTexture, uv()).rgb : vec3(1.0, 1.0, 1.0);
  const smoothNorm = normalize(normalWorldGeometry);
  const sunN = normalize(uSunDir);

  // v53.2: Swim-free local coordinates with vertical/diagonal gully & couloir relief
  const peakY = positionLocal.y;
  const worldNoise = fbm3(positionLocal.xz.mul(0.0085));
  const detailNoise = fbm3(positionLocal.xz.mul(0.028).add(vec2(11.3, 7.1)));
  const gullyCoord = vec2(
    positionLocal.x.mul(0.055).add(positionLocal.z.mul(0.032)),
    peakY.mul(0.024).sub(positionLocal.x.mul(0.018))
  );
  const gullyNoise = fbm3(gullyCoord.add(worldNoise.mul(1.8)));
  const gullyRidge = float(1.0).sub(abs(gullyNoise.mul(2.0).sub(1.0)));
  const sharpGully = pow(max(gullyRidge, 0.0001), 1.9);

  // Ridged multifractal rock relief (vertical/diagonal crags dominate over horizontal strata)
  const ridgeNoise = float(1.0).sub(abs(worldNoise.mul(2.0).sub(1.0)));
  const cragRidge = float(1.0).sub(abs(detailNoise.mul(2.0).sub(1.0)));
  const sharpCrag = pow(max(cragRidge, 0.0001), 1.75);
  // Tilted low-weight strata prevents horizontal blue-white banding on broad humps
  const strataWave = sin(
    peakY.mul(0.14).add(positionLocal.x.mul(0.020)).sub(positionLocal.z.mul(0.016)).add(worldNoise.mul(9.5))
  ).mul(0.5).add(0.5);
  const strataShade = mix(
    float(0.58),
    float(1.26),
    strataWave.mul(0.14).add(sharpCrag.mul(0.46)).add(sharpGully.mul(0.40))
  );

  // Screen-space faceted rock normal + stronger ridged & gully micro-normal perturbation (WGSL/WebGL2 safe)
  const dPdx = dFdx(positionWorld);
  const dPdy = dFdy(positionWorld);
  const rawFlat = normalize(cross(dPdx, dPdy).add(vec3(0.0, 1e-6, 0.0)));
  const flatNorm = select(dot(rawFlat, smoothNorm).lessThan(0.0), rawFlat.negate(), rawFlat);
  const rockHeight = ridgeNoise.mul(0.36).add(sharpCrag.mul(0.40)).add(sharpGully.mul(0.38)).add(strataWave.mul(0.05));
  const dHdx = dFdx(rockHeight);
  const dHdy = dFdy(rockHeight);
  const ridgeBump = dPdx.mul(dHdx).add(dPdy.mul(dHdy));
  const rockFacetNorm = normalize(
    mix(smoothNorm, flatNorm, float(0.76)).sub(ridgeBump.mul(0.40))
  );

  // Tighter altitude + slope + vertical-gully/couloir snowline (eliminates horizontal snow bands)
  const snowStart = uValleyParams.x.add(uValleyParams.y.mul(0.46));
  const snowFull = uValleyParams.x.add(uValleyParams.y.mul(0.94));
  const altSnow = smoothstep(
    snowStart,
    snowFull,
    peakY.add(ridgeNoise.sub(0.5).mul(36.0)).add(sharpGully.sub(0.45).mul(42.0))
  );
  const slopeSnow = smoothstep(
    0.40,
    0.58,
    rockFacetNorm.y.add(cragRidge.sub(0.5).mul(0.26)).add(sharpGully.sub(0.4).mul(0.24))
  );
  const couloirSnow = smoothstep(0.56, 0.78, gullyRidge.mul(0.72).add(ridgeNoise.mul(0.28)))
    .mul(smoothstep(0.18, 0.36, rockFacetNorm.y));
  const geomSnow = smoothstep(uSnowParams.x.mul(0.76), uSnowParams.x.mul(0.76).add(0.14), aSnowMask)
    .mul(smoothstep(0.12, 0.52, sharpGully.mul(0.55).add(cragRidge.mul(0.45)).add(0.18)));
  const snowMask = clamp(
    max(geomSnow, max(altSnow.mul(slopeSnow), altSnow.mul(couloirSnow).mul(0.94))),
    0.0,
    1.0
  );

  // Keep rock facets crisp on bare slopes while softening only deep snowfields slightly
  const wNorm = normalize(mix(rockFacetNorm, smoothNorm, snowMask.mul(0.36)));

  // Summit clearance factor (reused for snow alpenglow & aerial perspective)
  const summitClear = smoothstep(
    uValleyParams.x.add(uValleyParams.y.mul(0.48)),
    uValleyParams.x.add(uValleyParams.y.mul(1.18)),
    peakY
  );

  // High-contrast faceted granite shading with cool sky-fill relief on shadowed faces
  const nDotS = clamp(dot(wNorm, sunN), 0.0, 1.0);
  const rockNDotS = clamp(dot(rockFacetNorm, sunN), 0.0, 1.0);
  const skyFillDir = normalize(vec3(sunN.x.negate(), float(0.65), sunN.z.negate()));
  const rockFill = clamp(dot(rockFacetNorm, skyFillDir), 0.0, 1.0);
  const shadowRelief = mix(float(0.68), float(1.38), rockFill.mul(0.62).add(sharpGully.mul(0.38)));
  const rockShadow = vCol.mul(baseTex).mul(vec3(0.34, 0.43, 0.62)).mul(strataShade).mul(shadowRelief)
    .add(vec3(0.03, 0.05, 0.08).mul(sharpCrag).mul(rockFill));
  const rockSun = vCol.mul(baseTex).mul(vec3(1.22, 1.10, 0.96)).mul(strataShade)
    .add(vec3(0.11, 0.08, 0.05).mul(sharpCrag.mul(0.65).add(sharpGully.mul(0.35))));
  const graniteCol = mix(rockShadow, rockSun, smoothstep(0.14, 0.50, rockNDotS));

  // Crisp bright white sunlit alpine snow vs clean glacial-blue shadow
  const snowShadow = mix(vec3(0.50, 0.62, 0.80), uSnowBase.mul(vec3(0.56, 0.66, 0.86)), 0.30);
  const snowSun = mix(vec3(1.06, 1.05, 1.03), uSnowBase.mul(vec3(1.14, 1.12, 1.08)), 0.22);
  const snowAlpenglow = vec3(0.08, 0.05, 0.02).mul(pow(max(nDotS, 0.0001), 2.8)).mul(summitClear);
  const snowCol = mix(snowShadow, snowSun, smoothstep(0.12, 0.44, nDotS)).add(snowAlpenglow);

  let col = mix(graniteCol, snowCol, snowMask);

  // View & sun alignment for aerial perspective + ridge alpenglow rim
  const viewVec = positionWorld.sub(cameraPosition);
  const camDist = length(viewVec);
  const viewDir = normalize(viewVec);
  const sDot = max(dot(viewDir, sunN), 0.0001);
  const sunAlign = pow(sDot, 2.2).mul(0.62).add(pow(sDot, 5.5).mul(0.38));

  // Keep valleys misty while clearing upper sunlit summits sharply against the sky
  const distT = smoothstep(float(hazeConfig.minDist), float(hazeConfig.maxDist), camDist);
  const baseHaze = mix(float(hazeConfig.minHaze), float(hazeConfig.maxHaze), distT);
  const summitKeepClear = mix(float(1.0), float(0.10), summitClear.mul(float(0.65).add(snowMask.mul(0.35))));
  const hazeAmt = clamp(baseHaze.mul(summitKeepClear), 0.0, 0.56);
  const hazeTarget = mix(uHazeColor, uWarmHaze, clamp(sunAlign.mul(float(0.42).add(uSnowParams.y.mul(0.7))), 0.0, 0.85));
  col = mix(col, hazeTarget, hazeAmt);

  // Height-aware valley mist dissolve at mountain bases
  const heightAboveBase = peakY.sub(uValleyParams.x.sub(16.0));
  const valleyRaw = float(1.0).sub(smoothstep(0.0, uValleyParams.y, heightAboveBase));
  const valleyT = valleyRaw.mul(valleyRaw);
  const valleyCol = mix(uValleyCool, uValleyWarm, clamp(sunAlign.mul(0.82), 0.0, 0.92));
  col = mix(col, valleyCol, clamp(valleyT.mul(uValleyParams.z), 0.0, 0.82));

  // Tighter grazing sunlit granite crest rim (attenuated on bright snow so it never washes out)
  const grazing = pow(max(float(1.0).sub(clamp(abs(dot(wNorm, viewDir)), 0.0, 1.0)), 0.0001), 3.0);
  const sunFace = smoothstep(0.16, 0.78, nDotS);
  const rimGlow = grazing
    .mul(float(0.20).add(sunFace.mul(0.80)))
    .mul(pow(sDot, 1.65))
    .mul(float(0.35).add(summitClear.mul(0.65)))
    .mul(float(0.10).add(uSnowParams.y.mul(0.18)))
    .mul(float(1.0).sub(snowMask.mul(0.55)))
    .mul(uRimStrength);

  const mat = new MeshStandardNodeMaterial({
    bumpMap: bumpTexture || null,
    bumpScale: bumpTexture ? bumpScale : 0,
    roughness,
    metalness: 0.0,
    envMapIntensity,
    fog: false,
    side: THREE.BackSide
  });
  mat.colorNode = col;
  mat.emissiveNode = hazeTarget.mul(hazeAmt.mul(0.06))
    .add(valleyCol.mul(valleyT.mul(uValleyParams.z).mul(0.12)))
    .add(uWarmHaze.mul(rimGlow))
    .add(snowCol.mul(snowMask.mul(smoothstep(0.18, 0.62, nDotS)).mul(0.16)));
  mat.uniforms = {
    uHazeColor, uWarmHaze, uValleyCool, uValleyWarm,
    uSunDir, uSnowBase, uSnowParams, uValleyParams, uRimStrength
  };
  return mat;
}

// ---------------------------------------------------------------------------
// 9. Alpine Conifer Foliage, Trunk & Fern/Bush Wind + SSS Backlighting (v52)
// ---------------------------------------------------------------------------
export function createFoliageTSLMaterial(srcMat, {
  amp = 0.08,
  freq = 1.8,
  heightMin = 0.05,
  heightMax = 0.6,
  isCanopy = false,
  sssEnabled = false,
  sssStrength = 0.14,
  sssColor = [0.34, 0.44, 0.18],
  mossStrength = 0.16,
  mossColor = [0.22, 0.30, 0.14],
  localHeightSpan = 7.8,
  localHeightOffset = 1.6,
  sharedUniforms = null
} = {}) {
  const mods = getTSLModules();
  if (!mods || !srcMat) return null;

  const { MeshStandardNodeMaterial } = mods.webgpuMod;
  const { tslMod } = mods;
  const {
    uniform, uv, texture, vertexColor, positionLocal, positionWorld,
    normalWorldGeometry, cameraPosition, modelWorldMatrix,
    normalize, dot, max, clamp, pow, mix, smoothstep, sin, cos, vec2, vec3, vec4, float
  } = tslMod;
  const { vnoise } = createTSLNoiseHelpers(tslMod);

  const uTime = sharedUniforms?.uTime ?? uniform(0.0);
  const uWindStrength = sharedUniforms?.uWindStrength ?? uniform(1.0);
  const uSunDir = sharedUniforms?.uSunDir ?? uniform(new THREE.Vector3(0.58, 0.28, 0.76).normalize());
  const uSunColor = sharedUniforms?.uSunColor ?? uniform(new THREE.Color(1.0, 0.86, 0.66));

  const mat = new MeshStandardNodeMaterial({
    color: srcMat.color ? srcMat.color.clone() : new THREE.Color(0xffffff),
    map: srcMat.map || null,
    normalMap: srcMat.normalMap || null,
    normalScale: srcMat.normalScale ? srcMat.normalScale.clone() : new THREE.Vector2(1, 1),
    roughnessMap: srcMat.roughnessMap || null,
    roughness: srcMat.roughness ?? 0.88,
    metalness: srcMat.metalness ?? 0.01,
    alphaTest: srcMat.alphaTest ?? 0.0,
    side: srcMat.side ?? THREE.DoubleSide,
    vertexColors: Boolean(srcMat.vertexColors),
    fog: srcMat.fog !== undefined ? srcMat.fog : true,
    name: srcMat.name || ''
  });

  // A. Unified GPU Wind Sway (non-cyclic, roots/trunks stay 100% planted)
  const worldOrigin = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0));
  const idxF = tslMod.instanceIndex ? float(tslMod.instanceIndex) : float(0.0);
  const originXZ = vec2(worldOrigin.x.add(idxF.mul(1.73)), worldOrigin.z.add(idxF.mul(2.41)));
  const windGust = float(0.65).add(
    sin(uTime.mul(0.72).add(originXZ.x.mul(0.045)).add(originXZ.y.mul(0.032))).mul(0.35)
  );
  const windPhase = uTime.mul(float(freq))
    .add(originXZ.x.mul(0.31))
    .add(originXZ.y.mul(0.27));
  const hRaw = smoothstep(float(heightMin), float(heightMax), positionLocal.y);
  const windWeight = hRaw.mul(hRaw);
  const flutter = float(isCanopy ? 0.18 : 0.25);
  const zScale = float(isCanopy ? 0.68 : 0.78);
  const windDisp = sin(windPhase)
    .add(cos(windPhase.mul(2.13)).mul(flutter))
    .mul(float(amp))
    .mul(windWeight)
    .mul(windGust)
    .mul(uWindStrength);

  mat.positionNode = vec3(
    positionLocal.x.add(windDisp),
    positionLocal.y,
    positionLocal.z.add(windDisp.mul(zScale))
  );

  // B. Base Albedo + Alpha Cutout Preservation + Top-Facing Alpine Moss/Needle Micro-Variation
  // Note: NodeMaterial.setupDiffuseColor already multiplies colorNode by vertexColor() and vInstanceColor,
  // so we must NOT multiply by vertexColor() a second time here (prevents crushed double-AO).
  const mapSample = srcMat.map ? texture(srcMat.map, uv()) : null;
  const tintCol = vec3(mat.color.r, mat.color.g, mat.color.b);
  let baseCol = mapSample ? mapSample.rgb.mul(tintCol) : tintCol;
  if (isCanopy) {
    // Subtle per-tree hue/brightness modulation so neighboring spruces read as distinct organic trees
    const treeHash = vnoise(originXZ.mul(0.23).add(vec2(3.7, 11.9)));
    const warmCoolShift = mix(vec3(0.88, 0.96, 1.04), vec3(1.09, 1.04, 0.88), treeHash);
    baseCol = baseCol.mul(warmCoolShift);
  }
  // CRITICAL: Setting colorNode overrides MeshStandardNodeMaterial's built-in map alpha,
  // so we MUST wire opacityNode = mapSample.a for alphaTest cutouts (ferns, bushes, spruce needles)!
  if (mapSample && ((srcMat.alphaTest ?? 0) > 0 || srcMat.transparent)) {
    mat.opacityNode = mapSample.a;
  } else if (srcMat.alphaMap) {
    mat.opacityNode = texture(srcMat.alphaMap, uv()).g;
  }

  if (mossStrength > 0.0) {
    const N = normalize(normalWorldGeometry);
    const upFacing = smoothstep(0.18, 0.88, N.y);
    const microNoise = vnoise(positionWorld.xz.mul(isCanopy ? 0.55 : 2.4).add(vec2(positionWorld.y.mul(0.35), 0.0)));
    const macroNoise = vnoise(positionWorld.xz.mul(0.09).add(vec2(7.3, 13.1)));
    const crownMask = smoothstep(
      0.0,
      1.0,
      clamp(positionLocal.y.sub(float(localHeightOffset)).div(float(Math.max(0.1, localHeightSpan))), 0.0, 1.0)
    );
    const mossMask = upFacing
      .mul(mix(float(0.55), float(1.0), microNoise))
      .mul(mix(float(0.75), float(1.15), macroNoise))
      .mul(mix(float(0.30), float(1.0), crownMask))
      .mul(float(mossStrength));

    const uMossTint = vec3(mossColor[0], mossColor[1], mossColor[2]).mul(vec3(0.58, 0.62, 0.72));
    baseCol = mix(baseCol, baseCol.mul(0.76).add(uMossTint.mul(0.28)), clamp(mossMask, 0.0, 0.34));
  }

  // B2. Stage 4B: Subtle undergrowth ground-contact AO + micro-roughness variation (trees & bark untouched)
  const localHNorm = clamp(
    positionLocal.y.sub(float(localHeightOffset)).div(float(Math.max(0.1, localHeightSpan))),
    0.0,
    1.0
  );
  if (!isCanopy && sssEnabled) {
    // Gentle soil-lip grounding (0.78 at root -> 1.0 above ~42% height), complements baked vertex AO
    const groundAO = mix(float(0.78), float(1.0), smoothstep(0.0, 0.42, localHNorm));
    baseCol = baseCol.mul(groundAO);

    if (!srcMat.roughnessMap) {
      const roughVar = vnoise(positionWorld.xz.mul(3.2).add(vec2(positionWorld.y.mul(1.8), 0.0)));
      const tipGloss = smoothstep(0.25, 0.95, localHNorm);
      // Matte earthy bases (~0.90-0.95) -> slightly waxier frond tips (~0.62-0.78) catching raking sun
      const baseRough = float(srcMat.roughness ?? 0.88);
      mat.roughnessNode = clamp(
        baseRough.sub(tipGloss.mul(0.18)).add(roughVar.sub(0.5).mul(0.16)),
        0.58,
        0.96
      );
    }
  }

  mat.colorNode = baseCol;

  // C. Translucent Foliage Backlighting (Subsurface Rim — gated so shaded undersides never glow)
  if (sssEnabled) {
    const N = normalize(normalWorldGeometry);
    const L = normalize(uSunDir);
    const V = normalize(cameraPosition.sub(positionWorld));

    const nDotL = dot(N, L);
    const sunWrap = clamp(nDotL.mul(0.5).add(0.5), 0.0, 1.0);
    // v53.1: Stricter gates so side/lower/shadowed boughs stay deep forest-green instead of glowing lime
    const upGate = smoothstep(isCanopy ? 0.08 : -0.04, isCanopy ? 0.68 : 0.60, N.y);
    const heightGate = mix(float(isCanopy ? 0.06 : 0.08), float(1.0), smoothstep(0.32, 0.94, localHNorm));
    const litGate = smoothstep(0.42, 0.88, sunWrap).mul(upGate).mul(heightGate);

    const backDot = clamp(dot(V, L.negate()), 0.0, 1.0);
    const transmission = pow(max(backDot, 0.0001), float(isCanopy ? 4.2 : 3.4)).mul(litGate);
    const rimWrap = pow(max(sunWrap, 0.0001), float(isCanopy ? 3.2 : 2.6))
      .mul(litGate)
      .mul(isCanopy ? 0.14 : 0.20);

    // Pull lime-yellow caller tints back toward deep natural conifer/forest green
    const sssTint = vec3(sssColor[0], sssColor[1], sssColor[2])
      .mul(vec3(0.52, 0.56, 0.62))
      .mul(uSunColor);
    const effectiveSssStrength = float(Math.min(sssStrength, isCanopy ? 0.45 : 0.40) * (isCanopy ? 0.28 : 0.36));
    const sssGlow = baseCol.mul(sssTint).mul(transmission.add(rimWrap)).mul(effectiveSssStrength);
    // Minimal unshadowed floor so cast shadows stay deep (rely on scene hemisphere/IBL for ambient lift)
    const skyBounce = isCanopy ? vec3(0.008, 0.014, 0.020) : vec3(0.009, 0.013, 0.008);
    const skyFloor = baseCol.mul(skyBounce).mul(N.y.mul(0.5).add(0.5));
    mat.emissiveNode = sssGlow.add(skyFloor);
  }

  mat.uniforms = { uTime, uWindStrength, uSunDir, uSunColor };
  mat.userData = {
    ...(srcMat.userData || {}),
    isTSLFoliage: true,
    v52FoliageUniforms: mat.uniforms
  };
  return mat;
}
