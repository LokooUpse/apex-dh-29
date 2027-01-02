// ═══════════════════════════════════════════════════════════════════════════════
// APEX DH-29 // TSLMaterialUtils — Shared TSL Helpers & Node/Legacy Dual-Path
// ═══════════════════════════════════════════════════════════════════════════════

import * as THREE from 'three';
import { getActiveRendererContext, isNodeRendererActive } from './RendererFactory.js';

export { getActiveRendererContext, isNodeRendererActive };

/**
 * Returns { webgpuMod, tslMod, isNodeRenderer } if Node/TSL renderer is active,
 * or null on Legacy WebGLRenderer.
 */
export function getTSLModules() {
  const ctx = getActiveRendererContext();
  if (!ctx?.isNodeRenderer || !ctx.webgpuMod || !ctx.tslMod) return null;
  return {
    ctx,
    webgpuMod: ctx.webgpuMod,
    tslMod: ctx.tslMod
  };
}

/**
 * Reusable pure TSL 2D hash, value noise, and 3-octave FBM builders.
 */
export function createTSLNoiseHelpers(tslMod) {
  const { Fn, vec2, float, sin, dot, floor, fract, mix } = tslMod;

  const hash2 = Fn(([p]) => {
    return fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453123));
  });

  const vnoise = Fn(([p]) => {
    const i = floor(p);
    const f = fract(p);
    const u = f.mul(f).mul(vec2(3.0, 3.0).sub(f.mul(2.0)));
    return mix(
      mix(hash2(i), hash2(i.add(vec2(1.0, 0.0))), u.x),
      mix(hash2(i.add(vec2(0.0, 1.0))), hash2(i.add(vec2(1.0, 1.0))), u.x),
      u.y
    );
  });

  const fbm3 = Fn(([p]) => {
    const n1 = vnoise(p).mul(0.55);
    const n2 = vnoise(p.mul(2.05).add(vec2(17.3, 9.1))).mul(0.30);
    const n3 = vnoise(p.mul(4.12).add(vec2(4.7, 23.8))).mul(0.15);
    return n1.add(n2).add(n3);
  });

  return { hash2, vnoise, fbm3 };
}

/**
 * Copies standard PBR properties from an existing MeshStandardMaterial or MeshPhysicalMaterial
 * into a fresh MeshStandardNodeMaterial or MeshPhysicalNodeMaterial.
 */
export function clonePBRToNodeMaterial(srcMat) {
  const mods = getTSLModules();
  if (!mods || !srcMat) return srcMat;
  const { MeshStandardNodeMaterial, MeshPhysicalNodeMaterial } = mods.webgpuMod;

  const isPhys = Boolean(srcMat.isMeshPhysicalMaterial);
  const Ctor = (isPhys && MeshPhysicalNodeMaterial) ? MeshPhysicalNodeMaterial : MeshStandardNodeMaterial;
  if (!Ctor) return srcMat;

  const params = {
    color: srcMat.color ? srcMat.color.clone() : new THREE.Color(0xffffff),
    roughness: srcMat.roughness ?? 1.0,
    metalness: srcMat.metalness ?? 0.0,
    map: srcMat.map || null,
    normalMap: srcMat.normalMap || null,
    normalScale: srcMat.normalScale ? srcMat.normalScale.clone() : new THREE.Vector2(1, 1),
    roughnessMap: srcMat.roughnessMap || null,
    metalnessMap: srcMat.metalnessMap || null,
    aoMap: srcMat.aoMap || null,
    aoMapIntensity: srcMat.aoMapIntensity ?? 1.0,
    bumpMap: srcMat.bumpMap || null,
    bumpScale: srcMat.bumpScale ?? 1.0,
    alphaMap: srcMat.alphaMap || null,
    emissive: srcMat.emissive ? srcMat.emissive.clone() : new THREE.Color(0x000000),
    emissiveMap: srcMat.emissiveMap || null,
    emissiveIntensity: srcMat.emissiveIntensity ?? 1.0,
    envMapIntensity: srcMat.envMapIntensity ?? 1.0,
    transparent: Boolean(srcMat.transparent),
    opacity: srcMat.opacity ?? 1.0,
    alphaTest: srcMat.alphaTest ?? 0.0,
    side: srcMat.side ?? THREE.FrontSide,
    depthWrite: srcMat.depthWrite !== undefined ? srcMat.depthWrite : true,
    depthTest: srcMat.depthTest !== undefined ? srcMat.depthTest : true,
    vertexColors: Boolean(srcMat.vertexColors),
    flatShading: Boolean(srcMat.flatShading),
    fog: srcMat.fog !== undefined ? srcMat.fog : true,
    name: srcMat.name || ''
  };

  if (isPhys) {
    params.clearcoat = srcMat.clearcoat ?? 0.0;
    params.clearcoatRoughness = srcMat.clearcoatRoughness ?? 0.0;
    params.ior = srcMat.ior ?? 1.5;
    params.reflectivity = srcMat.reflectivity ?? 0.5;
    if (srcMat.sheen !== undefined) params.sheen = srcMat.sheen;
    if (srcMat.sheenRoughness !== undefined) params.sheenRoughness = srcMat.sheenRoughness;
    if (srcMat.sheenColor) params.sheenColor = srcMat.sheenColor.clone();
  }

  const nodeMat = new Ctor(params);
  nodeMat.userData = { ...(srcMat.userData || {}) };
  return nodeMat;
}

/**
 * Applies a view-space Sunset / Warm-Cool Fresnel rim light on Node/TSL materials
 * (replacing onBeforeCompile which is silently ignored on WebGPURenderer).
 * Returns the (possibly upgraded) material so callers can use:
 *   mat = applySunsetRimNode(mat, { intensity: 0.28, power: 2.8, ... });
 */
export function applySunsetRimNode(mat, {
  intensity = 0.28,
  power = 2.8,
  color = [1.0, 0.74, 0.50],
  upMin = -0.25,
  upMax = 0.80,
  upBase = 0.0,
  coolColor = null,
  skyFill = 0.0
} = {}) {
  const mods = getTSLModules();
  if (!mods || !mat) return mat;

  const { tslMod } = mods;
  const {
    normalView, positionViewDirection, normalize, clamp, dot,
    pow, smoothstep, mix, vec3, float, abs
  } = tslMod;

  const nodeMat = mat.isNodeMaterial ? mat : clonePBRToNodeMaterial(mat);
  const N = normalize(normalView);
  const V = normalize(positionViewDirection);
  const ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(ndv), float(power));

  let rimContribution;
  if (coolColor) {
    const warmMix = smoothstep(-0.35, 0.65, N.y.mul(0.58).add(N.x.mul(0.42)));
    const rimCol = mix(
      vec3(coolColor[0], coolColor[1], coolColor[2]),
      vec3(color[0], color[1], color[2]),
      warmMix
    );
    rimContribution = rimCol.mul(fresnel).mul(float(intensity));
  } else {
    const upFactor = upBase > 0
      ? float(upBase).add(float(1.0 - upBase).mul(smoothstep(upMin, upMax, N.y)))
      : smoothstep(upMin, upMax, N.y);
    rimContribution = vec3(color[0], color[1], color[2]).mul(fresnel).mul(upFactor).mul(float(intensity));
  }

  if (skyFill > 0) {
    const fill = vec3(0.18, 0.22, 0.30).mul(smoothstep(-0.45, 0.65, N.y)).mul(float(skyFill));
    rimContribution = rimContribution.add(fill);
  }

  const baseEmissive = nodeMat.emissive && (nodeMat.emissive.r > 0 || nodeMat.emissive.g > 0 || nodeMat.emissive.b > 0)
    ? vec3(nodeMat.emissive.r, nodeMat.emissive.g, nodeMat.emissive.b).mul(float(nodeMat.emissiveIntensity ?? 1.0))
    : vec3(0.0, 0.0, 0.0);

  nodeMat.emissiveNode = nodeMat.emissiveNode
    ? nodeMat.emissiveNode.add(rimContribution)
    : baseEmissive.add(rimContribution);

  return nodeMat;
}

/**
 * Helper to create a camera-facing billboard vertex position node for instanced particle quads
 * (PlaneGeometry(1, 1)) on WebGPU/TSL so particles never shrink to 1px WGSL points.
 * Uses view-space right/up basis derived from cameraViewMatrix.
 */
export function buildBillboardPositionNode(tslMod, centerWorldNode, sizeWorldNode, rotationRadNode = null) {
  const {
    positionLocal, cameraViewMatrix, modelWorldMatrixInverse,
    vec3, vec4, sin, cos
  } = tslMod;

  // Camera right & up vectors in world space are rows 0 and 1 of cameraViewMatrix
  const camRight = vec3(
    cameraViewMatrix.element(0).element(0),
    cameraViewMatrix.element(1).element(0),
    cameraViewMatrix.element(2).element(0)
  );
  const camUp = vec3(
    cameraViewMatrix.element(0).element(1),
    cameraViewMatrix.element(1).element(1),
    cameraViewMatrix.element(2).element(1)
  );

  let lx = positionLocal.x;
  let ly = positionLocal.y;
  if (rotationRadNode) {
    const c = cos(rotationRadNode);
    const s = sin(rotationRadNode);
    const rx = lx.mul(c).sub(ly.mul(s));
    const ry = lx.mul(s).add(ly.mul(c));
    lx = rx;
    ly = ry;
  }

  const worldPos = centerWorldNode
    .add(camRight.mul(lx.mul(sizeWorldNode)))
    .add(camUp.mul(ly.mul(sizeWorldNode)));

  return modelWorldMatrixInverse.mul(vec4(worldPos, 1.0)).xyz;
}


/**
 * Traverses a 3D group (e.g., BikeRig + Rider) on Node/WebGPU and upgrades
 * standard/physical materials with warm golden-hour sunset Fresnel rim lighting
 * (deduplicating shared materials via a Map so draw state & shader compilation stay minimal).
 */
export function upgradeGroupSunsetRimTSL(rootGroup, rimOpts = {}) {
  const mods = getTSLModules();
  if (!mods || !rootGroup || typeof rootGroup.traverse !== 'function') return 0;

  const { tslMod } = mods;
  const {
    normalView, positionViewDirection, normalize, clamp, dot,
    pow, smoothstep, vec3, float, abs
  } = tslMod;

  const intensity = rimOpts.intensity ?? 0.26;
  const power = rimOpts.power ?? 2.8;
  const color = rimOpts.color || [1.0, 0.74, 0.50];
  const maxUpgrades = rimOpts.maxUpgrades ?? 8;

  // Build ONE shared TSL rim node so WebGPURenderer reuses cached shader programs
  const N = normalize(normalView);
  const V = normalize(positionViewDirection);
  const ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(ndv), float(power));
  const upFactor = float(0.22).add(float(0.78).mul(smoothstep(-0.25, 0.80, N.y)));
  const sharedRimNode = vec3(color[0], color[1], color[2]).mul(fresnel).mul(upFactor).mul(float(intensity));

  // Rank unique opaque PBR materials by total vertex count so we only upgrade hero bike/rider surfaces
  const matStats = new Map();
  rootGroup.traverse((obj) => {
    if (!obj || !obj.isMesh || !obj.material) return;
    const verts = obj.geometry?.attributes?.position?.count || 0;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m || m.isNodeMaterial) continue;
      if (!m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial) continue;
      if (m.transparent && (m.opacity ?? 1) < 0.85) continue;
      let st = matStats.get(m);
      if (!st) { st = { mat: m, verts: 0, meshes: [] }; matStats.set(m, st); }
      st.verts += verts;
      st.meshes.push(obj);
    }
  });

  const topMats = Array.from(matStats.values())
    .sort((a, b) => b.verts - a.verts)
    .slice(0, maxUpgrades);

  const upgradedMap = new Map();
  for (const entry of topMats) {
    const nodeMat = clonePBRToNodeMaterial(entry.mat);
    const baseEmissive = nodeMat.emissive && (nodeMat.emissive.r > 0 || nodeMat.emissive.g > 0 || nodeMat.emissive.b > 0)
      ? vec3(nodeMat.emissive.r, nodeMat.emissive.g, nodeMat.emissive.b).mul(float(nodeMat.emissiveIntensity ?? 1.0))
      : null;
    nodeMat.emissiveNode = baseEmissive ? baseEmissive.add(sharedRimNode) : sharedRimNode;
    upgradedMap.set(entry.mat, nodeMat);
  }

  for (const entry of topMats) {
    const rep = upgradedMap.get(entry.mat);
    for (const obj of entry.meshes) {
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map((m) => upgradedMap.get(m) || m);
      } else if (obj.material === entry.mat) {
        obj.material = rep;
      }
    }
  }
  return upgradedMap.size;
}


/**
 * v52: Upgrades hero bike/cockpit/tire materials on WebGPU/NodeRenderer with:
 *  - A single shared live GPU uniform `uTrailDirt` (0..1) driving procedural alpine loam + wet mud speckles
 *  - Crisp Kashima-gold stanchions, twill carbon-weave clearcoat frame, and anodized rose/pink rim highlights
 * Returns { uTrailDirt, upgradedCount } (or { uTrailDirt: null, upgradedCount: 0 } on Legacy WebGL).
 */
export function applyBikeTSLPBRAndDirt(bikeRig, rimOpts = {}) {
  const mods = getTSLModules();
  if (!mods || !bikeRig) return { uTrailDirt: null, upgradedCount: 0 };

  const rootGroup = bikeRig.group || bikeRig.bikeRoot;
  if (!rootGroup || typeof rootGroup.traverse !== 'function') {
    return { uTrailDirt: null, upgradedCount: 0 };
  }

  const { tslMod } = mods;
  const {
    uniform, positionLocal, normalLocal, normalView, positionViewDirection,
    normalize, clamp, dot, pow, smoothstep, mix, vec2, vec3, float, abs,
    sin, length, texture, uv
  } = tslMod;

  const { vnoise } = createTSLNoiseHelpers(tslMod);
  const uTrailDirt = uniform(0.0);

  // Shared view-space Fresnel rim basis
  const Nv = normalize(normalView);
  const Vv = normalize(positionViewDirection);
  const ndv = clamp(abs(dot(Nv, Vv)), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(ndv), float(rimOpts.power ?? 2.6));
  const upMask = float(0.24).add(float(0.76).mul(smoothstep(-0.25, 0.80, Nv.y)));

  const warmRim = vec3(1.0, 0.76, 0.50).mul(fresnel).mul(upMask).mul(float(rimOpts.intensity ?? 0.24));
  const goldRim = vec3(1.0, 0.84, 0.44).mul(fresnel).mul(upMask).mul(float(0.32));
  const roseRim = vec3(1.0, 0.36, 0.68).mul(fresnel).mul(upMask).mul(float(0.28));

  const loamCol = vec3(0.49, 0.40, 0.30);     // #7d654d dry alpine loam
  const mudCol = vec3(0.29, 0.20, 0.125);     // #4a3320 wet trail mud speckle

  // Helper to attach procedural dirt + optional carbon weave + rim to a cloned NodeMaterial
  function buildUpgradedBikeMat(srcMat, kind) {
    const nodeMat = srcMat.isNodeMaterial ? srcMat : clonePBRToNodeMaterial(srcMat);
    if (!nodeMat || !nodeMat.isNodeMaterial) return srcMat;

    const baseRgb = nodeMat.color
      ? vec3(nodeMat.color.r, nodeMat.color.g, nodeMat.color.b)
      : vec3(0.5, 0.5, 0.5);
    let albedoNode = nodeMat.map ? texture(nodeMat.map, uv()).rgb.mul(baseRgb) : baseRgb;

    // Fine twill carbon-weave sheen on carbon frame parts
    if (kind === 'carbon') {
      const weaveCoord = positionLocal.xz.mul(64.0).add(vec2(positionLocal.y.mul(48.0), positionLocal.y.mul(-48.0)));
      const diagA = sin(weaveCoord.x.add(weaveCoord.y)).mul(0.5).add(0.5);
      const diagB = sin(weaveCoord.x.sub(weaveCoord.y)).mul(0.5).add(0.5);
      const weave = mix(diagA, diagB, float(0.5));
      albedoNode = albedoNode.mul(float(0.90).add(weave.mul(0.18)));
      if ('clearcoat' in nodeMat) {
        nodeMat.clearcoat = Math.max(nodeMat.clearcoat ?? 0, 0.92);
        nodeMat.clearcoatRoughness = Math.min(nodeMat.clearcoatRoughness ?? 0.14, 0.12);
      }
    } else if (kind === 'kashima') {
      nodeMat.metalness = Math.max(nodeMat.metalness ?? 0.92, 0.96);
      nodeMat.roughness = Math.min(nodeMat.roughness ?? 0.12, 0.09);
      if ('clearcoat' in nodeMat) {
        nodeMat.clearcoat = 1.0;
        nodeMat.clearcoatRoughness = 0.06;
      }
    }

    // Procedural trail dirt mask (zero cost when uTrailDirt == 0)
    const p = positionLocal;
    const nLoam = vnoise(vec2(p.x.mul(14.0).add(p.z.mul(11.0)), p.y.mul(16.0).add(p.z.mul(7.0))));
    const nSpeckle = vnoise(vec2(p.x.mul(46.0).sub(p.z.mul(39.0)), p.y.mul(42.0).add(p.x.mul(27.0))));
    const speckleMask = smoothstep(0.62, 0.86, nSpeckle);

    let zoneMask;
    if (kind === 'tire') {
      // Tires pick up heavy tread & sidewall dust
      const radial = clamp(length(vec2(p.x, p.y)).mul(2.4), 0.0, 1.0);
      zoneMask = clamp(float(0.55).add(radial.mul(0.35)).add(nLoam.mul(0.25)), 0.0, 1.0);
    } else if (kind === 'rim') {
      zoneMask = clamp(float(0.45).add(nLoam.mul(0.38)), 0.0, 1.0);
    } else if (kind === 'kashima') {
      // Stanchions stay relatively clean (wiper seals)
      zoneMask = clamp(float(0.10).add(nLoam.mul(0.14)), 0.0, 0.28);
    } else {
      // Frame/cockpit: stronger on bottom/underside surfaces
      const underside = smoothstep(0.35, -0.55, normalLocal.y);
      const lowBias = smoothstep(0.65, -0.15, p.y);
      zoneMask = clamp(float(0.20).add(underside.mul(0.42)).add(lowBias.mul(0.30)).add(nLoam.mul(0.22)), 0.0, 1.0);
    }

    const dirtFactor = clamp(uTrailDirt.mul(zoneMask), 0.0, 0.92);
    const dirtTint = mix(loamCol, mudCol, speckleMask.mul(0.72));
    nodeMat.colorNode = mix(albedoNode, dirtTint, dirtFactor);

    const baseRough = float(nodeMat.roughness ?? 0.5);
    nodeMat.roughnessNode = mix(baseRough, float(0.92), dirtFactor);

    // Emissive rim (dampened by dirt so muddy surfaces stay matte)
    const rim = kind === 'kashima' ? goldRim : (kind === 'anodizedRose' ? roseRim : warmRim);
    const cleanRim = rim.mul(float(1.0).sub(dirtFactor.mul(0.75)));
    const baseEmissive = nodeMat.emissive && (nodeMat.emissive.r > 0 || nodeMat.emissive.g > 0 || nodeMat.emissive.b > 0)
      ? vec3(nodeMat.emissive.r, nodeMat.emissive.g, nodeMat.emissive.b).mul(float(nodeMat.emissiveIntensity ?? 1.0))
      : null;
    nodeMat.emissiveNode = baseEmissive ? baseEmissive.add(cleanRim) : cleanRim;

    return nodeMat;
  }

  // Classify known PBR materials from bikeRig.pbr
  const pbr = bikeRig.pbr || {};
  const kindBySrcMat = new Map();
  const registerPbr = (m, kind) => {
    if (m && !m.isNodeMaterial && (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)) {
      kindBySrcMat.set(m, kind);
    }
  };
  registerPbr(pbr.kashimaGoldMat, 'kashima');
  registerPbr(pbr.carbonMat, 'carbon');
  registerPbr(pbr.frameLiveryMat, 'frame');
  registerPbr(pbr.anodizedRedMat, 'anodizedRose');
  registerPbr(pbr.anodizedGoldMat, 'kashima');
  registerPbr(pbr.anodizedBlackMat, 'frame');
  registerPbr(pbr.anodizedOrangeMat, 'frame');
  registerPbr(pbr.rawAluminumMat, 'frame');
  registerPbr(pbr.tireRubberMat, 'tire');
  registerPbr(pbr.rimMat, 'rim');

  // Also scan bikeRig.group for tire, rim, and lower-fork meshes whose materials aren't in pbr
  rootGroup.traverse((obj) => {
    if (!obj || !obj.isMesh || !obj.material) return;
    const nameL = (obj.name || '').toLowerCase();
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m || m.isNodeMaterial || kindBySrcMat.has(m)) continue;
      if (!m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial) continue;
      if (m.transparent && (m.opacity ?? 1) < 0.85) continue;
      const mNameL = (m.name || '').toLowerCase();
      if (nameL.includes('tire') || nameL.includes('tread') || mNameL.includes('tire')) {
        kindBySrcMat.set(m, 'tire');
      } else if (nameL.includes('rim') || mNameL.includes('rim')) {
        kindBySrcMat.set(m, 'rim');
      } else if (nameL.includes('stanchion') || mNameL.includes('kashima')) {
        kindBySrcMat.set(m, 'kashima');
      } else if (nameL.includes('fork') || nameL.includes('lower') || nameL.includes('swingarm') || nameL.includes('frame') || nameL.includes('bar')) {
        kindBySrcMat.set(m, 'frame');
      }
    }
  });

  // Upgrade each classified material once and swap references across the entire rig
  const upgradedMap = new Map();
  for (const [srcMat, kind] of kindBySrcMat.entries()) {
    const up = buildUpgradedBikeMat(srcMat, kind);
    if (up && up !== srcMat) {
      upgradedMap.set(srcMat, up);
    }
  }

  rootGroup.traverse((obj) => {
    if (!obj || !obj.isMesh || !obj.material) return;
    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map((m) => upgradedMap.get(m) || m);
    } else {
      const rep = upgradedMap.get(obj.material);
      if (rep) obj.material = rep;
    }
  });

  return { uTrailDirt, upgradedCount: upgradedMap.size };
}
