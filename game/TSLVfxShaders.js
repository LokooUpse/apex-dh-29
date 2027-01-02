// ═══════════════════════════════════════════════════════════════════════════════
// APEX DH-29 // TSLVfxShaders — Native WebGPU + WebGL2 Node VFX & Ghost Shaders
// Drop-in TSL replacements for all 10 VFX/Ghost ShaderMaterials:
//   1. TrailAtmosphereVFX: Sunlit Pollen Motes (SpriteNodeMaterial instanced quads)
//   2. TrailAtmosphereVFX: Falling Conifer Needles (SpriteNodeMaterial instanced quads)
//   3. TrailAtmosphereVFX: Volumetric Forest God Rays (MeshBasicNodeMaterial)
//   4. TrailAtmosphereVFX: High-Speed FPV Wind Ribbons (MeshBasicNodeMaterial)
//   5. TrailDustSprayVFX:  Volumetric Dust Plumes (SpriteNodeMaterial instanced quads)
//   6. TrailDustSprayVFX:  Instanced 3D Dirt/Rock Clods (MeshBasicNodeMaterial)
//   7. BikeImpactVFX:      Impact Dust Shockwave (SpriteNodeMaterial instanced quads)
//   8. BikeImpactVFX:      Debris 2x2 Atlas Sprites (SpriteNodeMaterial instanced quads)
//   9. BikeImpactVFX:      Instanced Impact Shale Granules (MeshBasicNodeMaterial)
//  10. GhostReplaySystem:  Fresnel Hologram Ghost (MeshBasicNodeMaterial)
// All materials expose `.uniforms` with matching keys for zero-friction CPU sync.
// ═══════════════════════════════════════════════════════════════════════════════

import * as THREE from 'three';
import { getTSLModules, createTSLNoiseHelpers } from './TSLMaterialUtils.js';

/**
 * Helper: builds an InstancedBufferGeometry of camera-facing 1x1 unit quads
 * sharing the exact Float32Array buffers of a particle pool.
 */
export function buildInstancedQuadGeometry(THREE, count, attrMap) {
  const quadBase = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quadBase.index;
  geo.setAttribute('position', quadBase.attributes.position);
  geo.setAttribute('uv', quadBase.attributes.uv);
  geo.instanceCount = count;

  const created = {};
  for (const [name, spec] of Object.entries(attrMap)) {
    const attr = new THREE.InstancedBufferAttribute(spec.array, spec.itemSize);
    if (spec.dynamic && THREE.DynamicDrawUsage !== undefined) {
      attr.setUsage(THREE.DynamicDrawUsage);
    }
    geo.setAttribute(name, attr);
    created[name] = attr;
  }
  return { geometry: geo, attributes: created };
}

// ---------------------------------------------------------------------------
// 1. Sunlit Forest Motes & Backlit Pine Flecks (TrailAtmosphereVFX)
// ---------------------------------------------------------------------------
export function createForestMotesTSL({ pixelRatio, opacity, sunDir }) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { SpriteNodeMaterial } = mods.webgpuMod;
  const {
    uniform, attribute, uv, cameraPosition,
    length, smoothstep, sin, cos, exp, max, min, clamp, mix, vec2, vec3, float, abs
  } = mods.tslMod;

  const uTime = uniform(0.0);
  const uPixelRatio = uniform(pixelRatio);
  const uOpacity = uniform(opacity);
  const uSunDir = uniform(new THREE.Vector3(sunDir.x, sunDir.y, sunDir.z).normalize());
  const uUltraBoost = uniform(0.0);

  const aPos = attribute('aPos', 'vec3');
  const aCol = attribute('aCol', 'vec3');
  const aSize = attribute('aSize', 'float');
  const aPhase = attribute('aPhase', 'float');
  const aKind = attribute('aKind', 'float');

  const vUv = uv().sub(vec2(0.5, 0.5));
  const r = length(vUv);

  // Kind 0: glowing pollen mote (tight core + soft halo)
  const pollenCore = exp(r.mul(r).mul(-38.0));
  const pollenHalo = smoothstep(0.5, 0.08, r).mul(0.55);
  const pollenShape = clamp(pollenCore.add(pollenHalo), 0.0, 1.0);

  // Kind 1: tumbling pine fleck (rotated slim oval)
  const ang = uTime.mul(1.8).add(aPhase.mul(6.283));
  const c = cos(ang);
  const s = sin(ang);
  const rx = vUv.x.mul(c).sub(vUv.y.mul(s));
  const ry = vUv.x.mul(s).add(vUv.y.mul(c));
  const fleckShape = smoothstep(0.36, 0.14, abs(rx)).mul(smoothstep(0.14, 0.04, abs(ry)));

  const isFleck = smoothstep(0.4, 0.6, aKind);
  const shape = mix(pollenShape, fleckShape, isFleck);

  const shimmer = float(0.65).add(sin(uTime.mul(2.4).add(aPhase.mul(17.0))).mul(0.35));
  const dist = length(cameraPosition.sub(aPos));
  const nearFade = smoothstep(1.2, 4.2, dist);
  const farFade = float(1.0).sub(smoothstep(24.0, 44.0, dist));
  const boost = float(1.0).add(uUltraBoost.mul(0.35));

  const mat = new SpriteNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    alphaTest: 0.004
  });
  mat.positionNode = aPos;
  mat.scaleNode = aSize.mul(0.032).mul(boost);
  mat.colorNode = aCol.mul(float(1.15).add(uUltraBoost.mul(0.25)));
  mat.opacityNode = clamp(shape.mul(shimmer).mul(nearFade).mul(farFade).mul(uOpacity), 0.0, 1.0);
  mat.uniforms = { uTime, uPixelRatio, uOpacity, uSunDir, uUltraBoost };
  return mat;
}

// ---------------------------------------------------------------------------
// 2. GPU-Wrapped Falling Conifer Needles (TrailAtmosphereVFX)
// ---------------------------------------------------------------------------
export function createFallingNeedlesTSL({ pixelRatio, opacity, volumeSize }) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { SpriteNodeMaterial } = mods.webgpuMod;
  const {
    uniform, attribute, uv, mod,
    length, smoothstep, sin, cos, clamp, vec2, vec3, float, abs
  } = mods.tslMod;

  const uTime = uniform(0.0);
  const uPixelRatio = uniform(pixelRatio);
  const uOpacity = uniform(opacity);
  const uCameraPos = uniform(new THREE.Vector3(0, 0, 0));
  const uVolumeSize = uniform(volumeSize.clone());

  const aPos = attribute('aPos', 'vec3');
  const aCol = attribute('aCol', 'vec3');
  const aSize = attribute('aSize', 'float');
  const aPhase = attribute('aPhase', 'float');
  const aFallSpeed = attribute('aFallSpeed', 'float');
  const aDrift = attribute('aDrift', 'float');

  // Spiral fall + camera-centered volume wrap
  const swirlX = sin(uTime.mul(1.3).add(aPhase.mul(6.283))).mul(aDrift);
  const swirlZ = cos(uTime.mul(1.1).add(aPhase.mul(4.7))).mul(aDrift);
  const fallen = vec3(
    aPos.x.add(swirlX),
    aPos.y.sub(uTime.mul(aFallSpeed)),
    aPos.z.add(swirlZ)
  );
  const halfVol = uVolumeSize.mul(0.5);
  const wrappedRel = mod(fallen.sub(uCameraPos).add(halfVol), uVolumeSize).sub(halfVol);
  const worldCenter = uCameraPos.add(wrappedRel);

  // Spinning tapered pine needle silhouette
  const vUv = uv().sub(vec2(0.5, 0.5));
  const ang = uTime.mul(2.1).add(aPhase.mul(12.56));
  const c = cos(ang);
  const s = sin(ang);
  const rx = vUv.x.mul(c).sub(vUv.y.mul(s));
  const ry = vUv.x.mul(s).add(vUv.y.mul(c));
  const needleShape = smoothstep(0.42, 0.12, abs(rx)).mul(smoothstep(0.11, 0.03, abs(ry)));

  const dist = length(wrappedRel);
  const nearFade = smoothstep(1.4, 3.6, dist);
  const farFade = float(1.0).sub(smoothstep(16.0, 28.0, dist));

  const mat = new SpriteNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    alphaTest: 0.01
  });
  mat.positionNode = worldCenter;
  mat.scaleNode = aSize.mul(0.028);
  mat.colorNode = aCol.mul(1.12);
  mat.opacityNode = clamp(needleShape.mul(nearFade).mul(farFade).mul(uOpacity), 0.0, 0.92);
  mat.uniforms = { uTime, uPixelRatio, uOpacity, uCameraPos, uVolumeSize };
  return mat;
}

// ---------------------------------------------------------------------------
// 3. Volumetric Forest God Rays (TrailAtmosphereVFX)
// ---------------------------------------------------------------------------
export function createGodRaysTSL({ opacity }) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { MeshBasicNodeMaterial } = mods.webgpuMod;
  const {
    uniform, attribute, uv, positionWorld, cameraPosition,
    normalize, length, dot, abs, exp, sin, mix, smoothstep, clamp, float
  } = mods.tslMod;

  const uTime = uniform(0.0);
  const uOpacity = uniform(opacity);
  const uUltraBoost = uniform(0.0);
  const uTopColor = uniform(new THREE.Color(0xffe3a0));
  const uBottomColor = uniform(new THREE.Color(0xff9d5c));

  const aNormal = attribute('aNormal', 'vec3');
  const aPhase = attribute('aPhase', 'float');
  const aIntensity = attribute('aIntensity', 'float');

  const vUv = uv();
  const lat = vUv.x.sub(0.5).mul(2.0);
  const latBell = exp(lat.mul(lat).mul(-3.2)).mul(0.78).add(smoothstep(1.0, 0.0, abs(lat)).mul(0.22));
  const longFade = smoothstep(0.0, 0.22, vUv.y).mul(smoothstep(1.0, 0.32, vUv.y));

  const dapple = float(0.78).add(
    sin(vUv.x.mul(9.0).add(uTime.mul(0.65)).add(aPhase)).mul(0.14)
      .add(sin(vUv.y.mul(5.0).sub(uTime.mul(0.45)).add(aPhase.mul(1.7))).mul(0.08))
  );

  const viewVec = cameraPosition.sub(positionWorld);
  const camDist = length(viewVec);
  const viewDir = normalize(viewVec);
  const facing = smoothstep(0.06, 0.45, abs(dot(normalize(aNormal), viewDir)));
  const distFade = smoothstep(3.5, 11.0, camDist).mul(float(1.0).sub(smoothstep(48.0, 95.0, camDist)));

  const col = mix(uBottomColor, uTopColor, vUv.y);
  const boost = float(1.0).add(uUltraBoost.mul(0.32));
  const alpha = clamp(latBell.mul(longFade).mul(dapple).mul(facing).mul(distFade).mul(aIntensity).mul(uOpacity).mul(boost), 0.0, 0.42);

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending
  });
  mat.colorNode = col;
  mat.opacityNode = alpha;
  mat.uniforms = { uTime, uOpacity, uUltraBoost, uTopColor, uBottomColor };
  return mat;
}

// ---------------------------------------------------------------------------
// 4. High-Speed FPV Wind Ribbons (TrailAtmosphereVFX)
// ---------------------------------------------------------------------------
export function createWindRibbonsTSL() {
  const mods = getTSLModules();
  if (!mods) return null;

  const { MeshBasicNodeMaterial } = mods.webgpuMod;
  const {
    uniform, attribute, uv, screenUV,
    length, sin, exp, mix, smoothstep, clamp, vec2, float
  } = mods.tslMod;

  const uColor = uniform(new THREE.Color(0xf2f6ff));
  const uGoldColor = uniform(new THREE.Color(0xfff4e6));
  const uRoseColor = uniform(new THREE.Color(0xff7aa8));
  const uRoseMix = uniform(0.0);
  const uOpacity = uniform(0.0);
  const aAlpha = attribute('aAlpha', 'float');

  const vUv = uv();
  const longTaper = sin(clamp(vUv.x, 0.0, 1.0).mul(3.14159265)).pow(1.4);
  const lat = vUv.y.sub(0.5).mul(2.0);
  const latProfile = exp(lat.mul(lat).mul(-5.2));

  // Peripheral screen mask (keep central trail clear)
  const ndc = screenUV.mul(2.0).sub(vec2(1.0, 1.0));
  const periph = smoothstep(0.42, 0.82, length(ndc));

  const baseCol = mix(uColor, uGoldColor, 0.35);
  const col = mix(baseCol, uRoseColor, clamp(uRoseMix, 0.0, 0.85));
  const alpha = clamp(longTaper.mul(latProfile).mul(periph).mul(aAlpha).mul(uOpacity), 0.0, 0.72);

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending
  });
  mat.colorNode = col;
  mat.opacityNode = alpha;
  mat.uniforms = { uColor, uGoldColor, uRoseColor, uRoseMix, uOpacity };
  return mat;
}

// ---------------------------------------------------------------------------
// 5. Volumetric Dust Plumes (TrailDustSprayVFX & BikeImpactVFX)
// ---------------------------------------------------------------------------
export function createDustSprayTSL({ dustTexture, sunColor, sunDir2, sunDir3, pixelRatio, projScale, ageAttrName = 'aAgeNorm' }) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { SpriteNodeMaterial } = mods.webgpuMod;
  const { tslMod } = mods;
  const {
    uniform, attribute, uv, texture, cameraPosition,
    normalize, length, dot, max, pow, mix, smoothstep, clamp, vec2, vec3, float
  } = tslMod;
  const { vnoise } = createTSLNoiseHelpers(tslMod);

  const uMap = dustTexture;
  const uTime = uniform(0.0);
  const uSunColor = uniform(sunColor.clone());
  const uSunDir = uniform(sunDir2 ? sunDir2.clone() : new THREE.Vector2(0.5, 0.5));
  const uSunDir3 = uniform(sunDir3.clone().normalize());
  const uPixelRatio = uniform(pixelRatio);
  const uProjScale = uniform(projScale || 360.0);

  const aPos = attribute('aPos', 'vec3');
  const aSize = attribute('aSize', 'float');
  const aAlpha = attribute('aAlpha', 'float');
  const aRotation = attribute('aRotation', 'float');
  const aGroundDist = attribute('aGroundDist', 'float');
  const aAge = attribute(ageAttrName, 'float');
  const aColor = attribute('aColor', 'vec3');

  const vUv = uv();
  const centered = vUv.sub(vec2(0.5, 0.5));
  const radDist = length(centered);

  const worldSeed = vec2(aPos.x.mul(0.27), aPos.z.mul(0.27));
  const wisp1 = vnoise(vUv.mul(4.2).add(worldSeed).add(vec2(uTime.mul(0.22), uTime.mul(-0.14))));
  const wisp2 = vnoise(vUv.mul(8.6).sub(worldSeed.mul(0.7)).add(vec2(uTime.mul(-0.18), aAge.mul(0.65))));
  const wisp = wisp1.mul(0.62).add(wisp2.mul(0.38));

  const radialFeather = float(1.0).sub(
    smoothstep(0.16, 0.49, radDist.add(float(0.5).sub(wisp).mul(0.13)))
  );

  let texAlpha;
  let texRGB = vec3(1.0, 1.0, 1.0);
  if (uMap) {
    const s = texture(uMap, vUv);
    texAlpha = s.a.mul(radialFeather);
    texRGB = s.rgb;
  } else {
    texAlpha = radialFeather;
  }

  const erodeLow = aAge.mul(0.42);
  const erodedAlpha = smoothstep(
    erodeLow,
    erodeLow.add(0.40),
    texAlpha.mul(float(0.72).add(wisp.mul(0.42)))
  );

  const viewVec = cameraPosition.sub(aPos);
  const camDist = length(viewVec);
  const viewDir = normalize(viewVec).negate();
  const sunDirN = normalize(uSunDir3);
  const mieCos = clamp(dot(viewDir, sunDirN), 0.0, 1.0);
  const mieScatter = pow(max(mieCos, 0.0001), 3.5).mul(smoothstep(0.35, 0.90, mieCos));

  const goldenAmber = vec3(0.95, 0.70, 0.46);
  const brownOchre  = vec3(0.52, 0.39, 0.27);
  const topGrad = clamp(float(0.55).sub(centered.y.mul(1.25)), 0.0, 1.0);
  const edgeTranslucency = float(1.0).sub(smoothstep(0.14, 0.70, erodedAlpha))
    .mul(smoothstep(0.02, 0.22, erodedAlpha));

  const frontLitCol = mix(brownOchre, aColor.mul(texRGB).mul(0.92), float(0.32).add(topGrad.mul(0.68)));
  const backlitTint = mix(uSunColor, goldenAmber, 0.58);
  const litCol = frontLitCol
    .add(backlitTint.mul(mieScatter.mul(erodedAlpha).mul(float(0.55).add(edgeTranslucency.mul(0.55)))))
    .add(backlitTint.mul(edgeTranslucency.mul(float(0.12).add(mieScatter.mul(0.35)))));

  const nearFade = smoothstep(0.85, 2.6, camDist);
  const groundFade = smoothstep(-0.08, 0.28, aGroundDist);
  const finalAlpha = clamp(erodedAlpha.mul(aAlpha).mul(nearFade).mul(groundFade), 0.0, 0.92);

  const mat = new SpriteNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    alphaTest: 0.004
  });
  mat.positionNode = aPos;
  mat.scaleNode = aSize.mul(0.82);
  mat.rotationNode = aRotation;
  mat.colorNode = litCol;
  mat.opacityNode = finalAlpha;
  mat.uniforms = {
    uMap: { value: dustTexture },
    uTime,
    uSunColor,
    uSunDir,
    uSunDir3,
    uPixelRatio,
    uProjScale
  };
  return mat;
}

export function createClodInstancedTSL({ sunColor, sunDir3, crisp = false }) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { MeshBasicNodeMaterial } = mods.webgpuMod;
  const {
    uniform, attribute, normalWorld, positionWorld, cameraPosition,
    normalize, length, dot, max, pow, mix, smoothstep, clamp, vec3, float
  } = mods.tslMod;

  const uSunColor = uniform(sunColor.clone());
  const uSunDir3 = uniform(sunDir3.clone().normalize());
  const aInstanceColor = attribute('aInstanceColor', 'vec3');
  const aInstanceAlpha = attribute('aInstanceAlpha', 'float');

  const N = normalize(normalWorld);
  const L = normalize(uSunDir3);
  const viewVec = cameraPosition.sub(positionWorld);
  const camDist = length(viewVec);
  const V = normalize(viewVec);

  // v53.2: Grounded earthy diffuse + warm bounce + back-gated rim (WGSL-safe pow)
  const ndl = clamp(dot(N, L).mul(0.52).add(0.32), 0.0, 1.0);
  const hemi = mix(vec3(0.24, 0.19, 0.15), vec3(0.40, 0.40, 0.42), N.y.mul(0.5).add(0.5));
  const backMask = smoothstep(0.25, 0.92, dot(L.negate(), V));
  const rim = pow(max(float(1.0).sub(clamp(dot(N, V), 0.0, 1.0)), 0.0001), crisp ? 3.2 : 2.6)
    .mul(backMask)
    .mul(crisp ? 0.22 : 0.14);

  const lit = aInstanceColor.mul(hemi.mul(0.48).add(uSunColor.mul(ndl.mul(crisp ? 0.78 : 0.68))))
    .add(uSunColor.mul(rim));
  const nearFade = smoothstep(0.6, 1.8, camDist);

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending
  });
  mat.colorNode = lit;
  mat.opacityNode = clamp(aInstanceAlpha.mul(nearFade), 0.0, 1.0);
  mat.uniforms = { uSunColor, uSunDir3 };
  return mat;
}

// ---------------------------------------------------------------------------
// 8. Debris 2x2 Atlas Sprites (BikeImpactVFX: splinters, needles, flint sparks)
// ---------------------------------------------------------------------------
export function createDebrisAtlasTSL({ debrisTexture, pixelRatio }) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { SpriteNodeMaterial } = mods.webgpuMod;
  const {
    uniform, attribute, uv, texture, cameraPosition,
    length, floor, mod, smoothstep, clamp, vec2, float
  } = mods.tslMod;

  const uPixelRatio = uniform(pixelRatio);
  const aPos = attribute('aPos', 'vec3');
  const aColor = attribute('aColor', 'vec3');
  const aSize = attribute('aSize', 'float');
  const aAlpha = attribute('aAlpha', 'float');
  const aRotation = attribute('aRotation', 'float');
  const aKind = attribute('aKind', 'float');

  const k = clamp(floor(aKind.add(0.5)), 0.0, 3.0);
  const colIdx = mod(k, 2.0);
  const rowIdx = floor(k.mul(0.5));
  const localUv = clamp(uv(), 0.04, 0.96);
  const atlasUv = vec2(
    colIdx.add(localUv.x).mul(0.5),
    float(1.0).sub(rowIdx).add(localUv.y).mul(0.5)
  );

  const texSample = texture(debrisTexture, atlasUv);
  const nearFade = smoothstep(0.55, 1.75, length(cameraPosition.sub(aPos)));

  const mat = new SpriteNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    alphaTest: 0.01
  });
  mat.positionNode = aPos;
  mat.scaleNode = aSize.mul(0.52);
  mat.rotationNode = aRotation;
  mat.colorNode = aColor.mul(texSample.rgb).mul(1.15);
  mat.opacityNode = clamp(texSample.a.mul(aAlpha).mul(nearFade), 0.0, 1.0);
  mat.uniforms = { uMap: { value: debrisTexture }, uPixelRatio };
  return mat;
}

// ---------------------------------------------------------------------------
// 10. Holographic Fresnel Ghost Bike + Rider (GhostReplaySystem)
// ---------------------------------------------------------------------------
export function createGhostHologramTSL({ color, opacity }) {
  const mods = getTSLModules();
  if (!mods) return null;

  const { MeshBasicNodeMaterial } = mods.webgpuMod;
  const {
    uniform, normalView, positionViewDirection, positionWorld, cameraPosition,
    normalize, length, dot, abs, pow, sin, mix, smoothstep, clamp, vec3, float
  } = mods.tslMod;

  const uColor = uniform(new THREE.Color(color));
  const uTime = uniform(0.0);
  const uOpacity = uniform(opacity);

  const camDist = length(cameraPosition.sub(positionWorld));
  const nearFade = smoothstep(2.6, 5.4, camDist);

  const N = normalize(normalView);
  const V = normalize(positionViewDirection);
  const ndotv = abs(dot(N, V));
  const fresnel = pow(float(1.0).sub(clamp(ndotv, 0.0, 1.0)), 1.85);

  const alpha = mix(0.08, 0.92, fresnel);
  const scan = float(0.88).add(sin(positionWorld.y.mul(34.0).sub(uTime.mul(4.2))).mul(0.12));
  const band = float(0.95).add(sin(positionWorld.y.mul(4.5).sub(uTime.mul(1.8))).mul(0.05));
  const finalAlpha = clamp(alpha.mul(scan).mul(band).mul(uOpacity).mul(nearFade), 0.0, 1.0);

  const edgeAccent = mix(vec3(0.22, 0.92, 1.0), vec3(1.0, 0.30, 0.62), smoothstep(-0.2, 0.8, N.y));
  const col = mix(uColor.mul(0.78), mix(uColor.mul(1.18), edgeAccent, 0.48), fresnel);

  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide
  });
  mat.colorNode = col;
  mat.opacityNode = finalAlpha;
  mat.uniforms = { uColor, uTime, uOpacity };
  return mat;
}
