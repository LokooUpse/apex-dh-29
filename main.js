/**
 * APEX DH-29 // ROSELINE STAGE — Main Game Orchestrator (v31 Release Build)
 * Upgrades in v6:
 *  - Grounded opaque-cutout alpine treeline ridge (zero floating cards) & snow-masked peaks
 *  - Wrap-lit conifer foliage, matte natural DH rider, harmonized Cyber-Rose bike & gunmetal FPV crowns
 *  - Dynamic FOV-scaled visible dust plumes, slope-normal skidmarks, micro-roughness terrain
 *  - Wind-twisted ribbon normals, yaw-aware wake, clean excluded-surface course tape breaks
 *  - Rebalanced physics: sprint stamina, split Pump (C/Ctrl) vs Bunny-Hop (Space), risk/reward Whip,
 *    fixed centerline crash respawn, exact halfWidth tape drag, bridge non-kicker, tiered crash recovery
 *  - Gate post colliders, tactile drift gravel audio, distinct callout SFX, terrain-clamped Chase camera
 *  - Tighter Gold (43.5s) / Silver (52.0s), NO CRASH & Flow finish rewards, sector ticks, stamina micro-bar
 *  - Complete GPU/VRAM teardown (track/bike/assets), WebGL init fallback, zero-GC hot loop, clean reset()
 */

import * as THREE from 'three';

import { buildDownhillBike } from './bike/DownhillBikeAssembly.js';
import { createFullTrailAssetPackAsync } from './trail/TrailAssetPack.js';
import { createDownhillTrack } from './game/DownhillTerrainTrack.js';
import { createAlpineTerrainMaterial } from './game/AlpineTerrainMaterial.js';
import { createAlpineBackdrop, createAlpineIBLScene } from './game/AlpineBackdropModule.js';
import { createTrailSceneryDressing } from './game/TrailSceneryDressing.js';
import { BikePhysicsEngine } from './game/BikePhysicsEngine.js';
import { PinkTrailUI } from './game/PinkTrailUI.js';
import { BikeAudioAndVFX } from './game/BikeAudioAndVFX.js';
import { TrailDustSprayVFX } from './game/TrailDustSprayVFX.js';
import { TrailAtmosphereVFX } from './game/TrailAtmosphereVFX.js';
import { BikeImpactVFX } from './game/BikeImpactVFX.js';
import { GhostReplaySystem } from './game/GhostReplaySystem.js';
import { V49WorldManager } from './game/V49WorldManager.js';
import { AlpineGPUGrassField } from './game/v51/AlpineGPUGrassField.js';
import { AlpineShoulderScreeField } from './game/v52/AlpineShoulderScreeField.js';
import { createFoliageTSLMaterial } from './game/TSLEnvironmentShaders.js';
import { TVReplayController } from './game/TVReplayController.js';
import { buildCourseTapeLayout } from './game/CourseTapeLayout.js';
import { createCourseTapeAssets } from './game/CourseTapeAssets.js';
import { CourseTapeSystem } from './game/CourseTapePhysics.js';
import { PostProcessPipeline } from './game/PostProcessPipeline.js';
import { createRendererContext } from './game/RendererFactory.js';
import { upgradeGroupSunsetRimTSL, applyBikeTSLPBRAndDirt } from './game/TSLMaterialUtils.js';
import { TSLPostProcessPipeline } from './game/TSLPostProcessPipeline.js';
import { RiderRagdollSystem } from './game/RiderRagdollSystem.js';
import * as TrackCatalog from './game/TrackCatalog.js';
import { TRACK_CATALOG, DEFAULT_TRACK_ID, getTrackConfig } from './game/TrackCatalog.js';
import { createAlpineBirds } from './game/AlpineBirdsModule.js';
import { createPhotoModeController } from './game/PhotoModeController.js';
import { createTrailSkidMarks } from './game/TrailSkidMarksVFX.js';
import { createVisorSplatterVFX } from './game/VisorSplatterVFX.js';

const SUN_DIR = new THREE.Vector3(0.58, 0.28, 0.76).normalize();
const ALPINE_FOG_HEX = '#c4aea8';

const ATMOSPHERE_PRESET_LOOKS = {
  'golden-alpine': {
    sunDir: [0.58, 0.28, 0.76],
    midColor: '#6f8fc0',
    groundColor: '#3b3532',
    bandTint: [0.95, 0.46, 0.18],
    cloudShadowColor: [0.46, 0.45, 0.56],
    cloudLitColor: [0.98, 0.74, 0.50],
    hemiSky: '#92b7e6',
    hemiGround: '#725946',
    fillColor: '#8ebaff',
    hemiIntensity: 1.55,
    fillIntensity: 0.95,
    envIntensity: 0.96,
    exposure: 1.12,
    mieTint: [1.00, 0.72, 0.42],
    sunTint: [1.00, 0.88, 0.68],
    shadowTint: [0.97, 0.99, 1.04],
    highlightTint: [1.04, 1.01, 0.96],
    fogDensityScale: 0.56,
  },
  'crisp-dawn': {
    sunDir: [0.46, 0.36, 0.81],
    midColor: '#4e84c2',
    groundColor: '#2e3b48',
    bandTint: [0.98, 0.84, 0.62],
    cloudShadowColor: [0.44, 0.54, 0.67],
    cloudLitColor: [1.0, 0.92, 0.78],
    hemiSky: '#9fc6f0',
    hemiGround: '#686158',
    fillColor: '#9bc9ff',
    hemiIntensity: 1.62,
    fillIntensity: 0.88,
    envIntensity: 0.98,
    exposure: 1.08,
    mieTint: [0.85, 0.92, 1.00],
    sunTint: [1.00, 0.96, 0.90],
    shadowTint: [0.95, 0.99, 1.05],
    highlightTint: [0.99, 1.01, 1.03],
    fogDensityScale: 0.50,
  },
  'amber-dusk': {
    sunDir: [-0.51, 0.24, 0.82],
    midColor: '#5c426b',
    groundColor: '#2a1f22',
    bandTint: [1.0, 0.42, 0.18],
    cloudShadowColor: [0.31, 0.24, 0.39],
    cloudLitColor: [1.0, 0.62, 0.36],
    hemiSky: '#9694cc',
    hemiGround: '#6f4e3e',
    fillColor: '#889ee0',
    hemiIntensity: 1.48,
    fillIntensity: 1.05,
    envIntensity: 0.92,
    exposure: 1.16,
    mieTint: [1.00, 0.48, 0.22],
    sunTint: [1.00, 0.68, 0.38],
    shadowTint: [0.96, 0.94, 1.06],
    highlightTint: [1.06, 0.99, 0.92],
    fogDensityScale: 0.60,
  },
};

function resolveAtmosphereLook(atm) {
  const raw = typeof atm === 'string' ? atm : (atm?.preset ?? 'golden-alpine');
  const key = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/[_\s]+/g, '-') : 'golden-alpine';
  return ATMOSPHERE_PRESET_LOOKS[key] || ATMOSPHERE_PRESET_LOOKS['golden-alpine'];
}

function disposeObject3DTree(root) {
  if (!root || typeof root.traverse !== 'function') return;
  const geoms = new Set();
  const mats = new Set();
  const texs = new Set();
  root.traverse((obj) => {
    if (obj.geometry) geoms.add(obj.geometry);
    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) {
        if (!m) continue;
        mats.add(m);
        for (const key of Object.keys(m)) {
          const val = m[key];
          if (val && val.isTexture) texs.add(val);
        }
        if (m.uniforms && typeof m.uniforms === 'object') {
          for (const uKey of Object.keys(m.uniforms)) {
            const uVal = m.uniforms[uKey]?.value;
            if (uVal && uVal.isTexture) texs.add(uVal);
          }
        }
      }
    }
  });
  for (const t of texs) t.dispose?.();
  for (const g of geoms) g.dispose?.();
  for (const m of mats) m.dispose?.();
}

function disposeInstancedMeshes(root) {
  if (!root || typeof root.traverse !== 'function') return;
  root.traverse((obj) => {
    if (obj && obj.isInstancedMesh && typeof obj.dispose === 'function') {
      obj.dispose();
    }
  });
}

function collectSharedGeometries(...assetPacks) {
  const shared = new Set();
  const visited = new Set();
  const walk = (val) => {
    if (!val || typeof val !== 'object' || visited.has(val)) return;
    visited.add(val);
    if (val.isBufferGeometry) {
      shared.add(val);
      return;
    }
    if (val.isObject3D && typeof val.traverse === 'function') {
      val.traverse((child) => {
        if (child && child.geometry) shared.add(child.geometry);
      });
      return;
    }
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) walk(val[i]);
      return;
    }
    if (val instanceof Map || val instanceof Set) {
      for (const item of val.values()) walk(item);
      return;
    }
    for (const key of Object.keys(val)) {
      walk(val[key]);
    }
  };
  for (const pack of assetPacks) walk(pack);
  return shared;
}

function disposeTrackGroupNonSharedGeometries(root, sharedGeometries) {
  if (!root || typeof root.traverse !== 'function') return;
  const geoms = new Set();
  root.traverse((obj) => {
    if (!obj) return;
    if (obj.isInstancedMesh && typeof obj.dispose === 'function') {
      obj.dispose();
    }
    if (obj.geometry && (!sharedGeometries || !sharedGeometries.has(obj.geometry))) {
      geoms.add(obj.geometry);
    }
  });
  for (const g of geoms) g.dispose?.();
}


function showFatalError(container, message) {
  const box = document.createElement('div');
  box.setAttribute('role', 'alert');
  box.style.cssText =
    'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;' +
    'background:#0b0e14;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;text-align:center;z-index:9999;';

  const card = document.createElement('div');
  card.style.cssText =
    'max-width:440px;padding:24px;border:1px solid rgba(224,74,130,0.45);border-radius:8px;' +
    'background:rgba(18,22,28,0.94);box-shadow:0 16px 48px rgba(0,0,0,0.45);';

  const heading = document.createElement('h2');
  heading.style.cssText = 'margin:0 0 10px;color:#e04a82;font-size:20px;font-weight:700;';
  heading.textContent = 'APEX DH-29 — WebGL недоступен';

  const body = document.createElement('p');
  body.style.cssText = 'margin:0;color:#cbd5e1;font-size:14px;line-height:1.5;word-break:break-word;';
  body.textContent = message == null ? '' : String(message);

  card.appendChild(heading);
  card.appendChild(body);
  box.appendChild(card);
  container.appendChild(box);
}

const yieldFrame = () => new Promise((r) => {
  let done = false;
  const finish = () => { if (!done) { done = true; r(); } };
  setTimeout(finish, 50);
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => setTimeout(finish, 0));
  }
});

let runtimeToastTimer = null;

function showRuntimeToast(container, message, isStatus = false) {
  if (runtimeToastTimer) {
    clearTimeout(runtimeToastTimer);
    runtimeToastTimer = null;
  }
  const existing = document.getElementById('apex-dh-runtime-toast');
  if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
  const toast = document.createElement('div');
  toast.id = 'apex-dh-runtime-toast';
  toast.setAttribute('role', isStatus ? 'status' : 'alert');
  const borderCol = isStatus ? 'rgba(148,163,184,0.55)' : 'rgba(224,74,130,0.55)';
  toast.style.cssText =
    'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);max-width:90vw;padding:10px 16px;' +
    `border:1px solid ${borderCol};border-radius:6px;background:rgba(18,22,28,0.94);` +
    'color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;font-size:12px;z-index:9999;pointer-events:none;';
  const msgText = message == null ? 'неизвестная ошибка' : String(message);
  toast.textContent = isStatus ? msgText : `Ошибка: ${msgText}`;
  (container || document.body).appendChild(toast);
  runtimeToastTimer = setTimeout(() => {
    runtimeToastTimer = null;
    if (toast.parentNode) toast.parentNode.removeChild(toast);
  }, 5500);
}

async function initGame() {
  const container = document.getElementById('game-canvas-wrap') || document.body;
  const loader = window.__APEX_DH_LOADER__;
  const isMobileLike = Boolean(
    window.matchMedia && window.matchMedia('(pointer: coarse)').matches
  ) || window.innerWidth < 900;

  loader?.setProgress(10, 'Инициализация WebGPU / TSL и освещения...');
  await yieldFrame();

  // 1. Renderer with 3-tier fallback: WebGPU -> WebGL2 (Node/TSL) -> Legacy WebGL
  let rendererCtx;
  let renderer;
  try {
    rendererCtx = await createRendererContext({
      antialias: !isMobileLike,
    });
    renderer = rendererCtx.renderer;
  } catch (err) {
    showFatalError(
      container,
      'Не удалось инициализировать WebGPU/WebGL. Проверьте аппаратное ускорение в настройках браузера и обновите страницу.'
    );
    return;
  }
  const isNodeRenderer = Boolean(rendererCtx.isNodeRenderer);
  const _urlParams = new URLSearchParams(location.search || '');
  const _enableCsm = _urlParams.get('csm') !== '0';
  const _enableGrass = _urlParams.get('grass') !== '0';
  const _enableGtao = _urlParams.get('gtao') !== '0';
  const _rawUrlQuality = (_urlParams.get('quality') || '').toLowerCase();
  const _urlQualityOverride = ['low', 'medium', 'high', 'ultra'].includes(_rawUrlQuality) ? _rawUrlQuality : null;
  function withQualityOverride(settings) {
    if (!_urlQualityOverride) return settings;
    const base = settings && typeof settings === 'object' ? { ...settings } : {};
    base.quality = _urlQualityOverride;
    base.postProcess = _urlQualityOverride !== 'low';
    if (_urlQualityOverride === 'low') base.shadows = false;
    return base;
  }
  window.__APEX_RENDERER_INFO__ = {
    backendId: rendererCtx.backendId,
    backendLabel: rendererCtx.backendLabel,
    gpuName: rendererCtx.gpuName,
    isNodeRenderer: rendererCtx.isNodeRenderer,
    isWebGPU: rendererCtx.isWebGPU,
  };
  console.info(`[APEX DH-29] Renderer: ${rendererCtx.backendLabel} | GPU: ${rendererCtx.gpuName}`);

  let currentMaxDpr = isMobileLike ? 1.5 : 2.0;
  const initialDpr = Math.min(window.devicePixelRatio || 1, currentMaxDpr);
  renderer.setPixelRatio(initialDpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  if (!isNodeRenderer) {
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
  }
  container.appendChild(renderer.domElement);

  const postProcess = isNodeRenderer
    ? new TSLPostProcessPipeline(rendererCtx, {
        width: Math.max(1, window.innerWidth),
        height: Math.max(1, window.innerHeight),
        dpr: initialDpr,
        enabled: false,
        gtaoAllowed: _enableGtao,
      })
    : new PostProcessPipeline(renderer, {
        width: Math.max(1, window.innerWidth),
        height: Math.max(1, window.innerHeight),
        dpr: initialDpr,
        enabled: false,
      });

  // 2. Scene, Unified Alpine Sky & Outdoor Sky-IBL
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(ALPINE_FOG_HEX);
  scene.fog = new THREE.FogExp2(ALPINE_FOG_HEX, 0.00082);

  const activeSunDir = SUN_DIR.clone();
  const sunOffset = activeSunDir.clone().multiplyScalar(115);

  let envRT = null;
  function rebuildEnvMap(atmosphere = null, envIntensity = 0.96) {
    if (envRT) {
      envRT.dispose();
      envRT = null;
    }
    const pmrem = rendererCtx.createPMREMGenerator();
    if (!pmrem) return;
    const alpineIBLScene = createAlpineIBLScene(THREE, activeSunDir, atmosphere ? { atmosphere } : {});
    envRT = pmrem.fromScene(alpineIBLScene, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = envIntensity;
    disposeObject3DTree(alpineIBLScene);
    pmrem.dispose();
  }
  rebuildEnvMap();

  // 3. Synchronized Alpine Golden Hour Lighting with Texel-Snapped Dynamic Shadow Box
  const hemiLight = new THREE.HemisphereLight('#92b7e6', '#725946', 1.55);
  scene.add(hemiLight);

  const baseShadowMapSize = isMobileLike ? 1024 : 2048;
  const baseShadowExtent = 30;
  let currentQuality = 'high';
  let shadowMapSize = baseShadowMapSize;
  let shadowExtent = baseShadowExtent;
  let shadowTexelWorld = (shadowExtent * 2) / shadowMapSize;

  const sunLight = new THREE.DirectionalLight('#ffd196', 3.15);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 260;
  sunLight.shadow.camera.left = -shadowExtent;
  sunLight.shadow.camera.right = shadowExtent;
  sunLight.shadow.camera.top = shadowExtent;
  sunLight.shadow.camera.bottom = -shadowExtent;
  sunLight.shadow.bias = -0.00025;
  sunLight.shadow.normalBias = 0.020;
  const baseShadowRadius = sunLight.shadow.radius;
  let csmShadow = null;
  let _lastCsmFov = 64;
  if (isNodeRenderer && _enableCsm) {
    const csmMapSize = isMobileLike ? 1024 : 2048;
    sunLight.shadow.mapSize.set(csmMapSize, csmMapSize);
    sunLight.shadow.bias = -0.00020;
    sunLight.shadow.normalBias = 0.025;
    sunLight.shadow.camera.far = 420;
  }
  scene.add(sunLight);
  scene.add(sunLight.target);
  if (isNodeRenderer && _enableCsm) {
    try {
      const { CSMShadowNode } = await import('three/addons/csm/CSMShadowNode.js');
      csmShadow = new CSMShadowNode(sunLight, {
        cascades: 3,
        maxFar: 180,
        mode: 'custom',
        customSplitsCallback: (_n, _near, far, target) => {
          target.push(18 / far, 65 / far, 1);
        },
        lightMargin: 120,
      });
      csmShadow.fade = false; // r178 bug guard: keep fade=false
      sunLight.shadow.shadowNode = csmShadow;
      postProcess?.setVolumetricRefs?.(sunLight, csmShadow);
      console.info('[APEX DH-29] CSMShadowNode active (3 cascades: 18m / 65m / 180m)');
    } catch (csmErr) {
      console.warn('[APEX DH-29] CSMShadowNode init skipped:', csmErr?.message || csmErr);
      csmShadow = null;
    }
  }

  // Cool-blue opposite fill/rim light (no shadows) so shaded left slope & FPV fork crown never crush to black
  const fillLight = new THREE.DirectionalLight('#8ebaff', 0.95);
  fillLight.castShadow = false;
  fillLight.position.set(-activeSunDir.x * 52, 26, -activeSunDir.z * 52);
  scene.add(fillLight);

  // 4. Camera
  const camera = new THREE.PerspectiveCamera(
    64,
    Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight),
    0.05,
    2400
  );

  // 5. Dynamic Multi-Track World State & Shared Asset Bundles
  loader?.setProgress(24, 'Генерация альпийской трассы...');
  await yieldFrame();
  const trailAssetOpts = isMobileLike
    ? { isMobile: true, texSize: 512, graniteSize: 512, shaleSize: 512 }
    : {};
  const trailAssets = await createFullTrailAssetPackAsync(THREE, trailAssetOpts, async (pct, label) => {
    loader?.setProgress(pct, label);
    await yieldFrame();
  });
  const courseTapeAssets = createCourseTapeAssets(THREE);
  const sharedAssetGeometries = collectSharedGeometries(trailAssets, courseTapeAssets);

  loader?.setProgress(42, 'Процедурные материалы и рельеф...');
  await yieldFrame();
  const alpineTerrainMatBundle = createAlpineTerrainMaterial(
    THREE,
    isMobileLike ? { textureSize: 512 } : {}
  );
  const terrainMaterial = alpineTerrainMatBundle?.material || null;
  terrainMaterial?.setQuality?.(currentQuality);

  let activeTrackId = DEFAULT_TRACK_ID;
  let track = null;
  let backdrop = null;
  let scenery = null;
  let courseTapeLayout = null;
  let courseTapeSystem = null;

  // Forward-declared subsystems & session state (initialized before initial loadTrack to avoid TDZ)
  let bikeRig = null;
  let physics = null;
  let ragdollSystem = null;
  let ghostSystem = null;
  let audioVfx = null;
  let dustVfx = null;
  let atmosphereVfx = null;
  let impactVfx = null;
  let trailSkidMarks = null;
  let visorSplatter = null;
  let _visorMudCd = 0;
  let _visorDustCd = 0;
  let _visorWaterCd = 0;
  let alpineBirds = null;
  let photoMode = null;
  let v49World = null;
  let alpineGrass = null;
  let alpineScree = null;
  let tvReplay = null;
  let ui = null;

  let gameState = 'menu'; // 'menu' | 'playing' | 'paused' | 'finished'
  let lastPhysicsState = null;
  let needsStaticRender = false;
  let _shadowDirty = true;
  let _lastShadowTargetX = NaN;
  let _lastShadowTargetY = NaN;
  let _lastShadowTargetZ = NaN;
  let _lastShadowSunX = NaN;
  let _lastShadowSunY = NaN;
  let _lastShadowSunZ = NaN;
  let _lastShadowBikeX = NaN;
  let _lastShadowBikeY = NaN;
  let _lastShadowBikeZ = NaN;
  let _lastShadowBikeYaw = NaN;
  let _lastShadowBikePitch = NaN;
  let _lastShadowBikeRoll = NaN;
  let _lastShadowMode = null;
  let _lastShadowCameraMode = null;
  function markShadowMapDirty() {
    _shadowDirty = true;
    if (renderer.shadowMap.enabled) {
      renderer.shadowMap.needsUpdate = true;
    }
  }
  let lastHandledCrashId = 0;
  let crashSlowMoTimer = 0;
  let bottomOutHitstopTimer = 0;
  let bottomOutHitstopCooldown = 0;
  let landingPulseCooldown = 0;
  let whipSnapCooldown = 0;
  let bikeDirtLevel = 0;

  // v29 Trackmania Split Deltas & Medals state
  let lastHandledSplitSeq = 0;
  let activePaceTarget = null;
  let runSplitTimes = [];
  let runSplitDeltas = [];

  const FALLBACK_MEDAL_LABELS = {
    author: 'АВТОР',
    gold: 'ЗОЛОТО',
    silver: 'СЕРЕБРО',
    bronze: 'БРОНЗА',
    none: 'БЕЗ МЕДАЛИ',
  };
  const FALLBACK_MEDAL_RANKS = { none: 0, bronze: 1, silver: 2, gold: 3, author: 4 };
  const DEFAULT_SECTOR_NAMES = [
    'СТАРТОВЫЙ РАЗГОН',
    'КОРНЕВОЙ СБРОС',
    'КАМЕННАЯ СЕКЦИЯ',
    'ЛЕСНОЙ ТРАВЕРС',
    'ФИНИШНЫЙ СПРИНТ',
  ];

  function getMedalLabelSafe(tier) {
    const labels = TrackCatalog.MEDAL_LABELS || FALLBACK_MEDAL_LABELS;
    return labels[tier] || FALLBACK_MEDAL_LABELS[tier] || FALLBACK_MEDAL_LABELS.none;
  }

  function getMedalRankSafe(tier) {
    if (typeof TrackCatalog.getMedalRank === 'function') {
      return TrackCatalog.getMedalRank(tier);
    }
    return FALLBACK_MEDAL_RANKS[String(tier || 'none').toLowerCase()] ?? 0;
  }

  function getMedalsForTrack(cfg) {
    if (typeof TrackCatalog.getTrackMedals === 'function') {
      const m = TrackCatalog.getTrackMedals(cfg?.id ?? cfg);
      if (m && typeof m === 'object') return m;
    }
    const gold = Number(cfg?.goldSec) > 0 ? Number(cfg.goldSec) : 118.0;
    const silver = Number(cfg?.silverSec) > 0 ? Number(cfg.silverSec) : gold * 1.15;
    const bronze = Number(cfg?.bronzeSec) > 0 ? Number(cfg.bronzeSec) : silver * 1.18;
    const author = Number(cfg?.authorSec) > 0 ? Number(cfg.authorSec) : Math.round(gold * 0.91 * 100) / 100;
    return { author, gold, silver, bronze };
  }

  function evalMedalForTime(timeSec, cfg) {
    const t = Number(timeSec);
    if (!Number.isFinite(t) || t <= 0) return 'none';
    if (typeof TrackCatalog.evaluateMedal === 'function') {
      return TrackCatalog.evaluateMedal(cfg?.id ?? cfg, t);
    }
    const m = getMedalsForTrack(cfg);
    if (t <= m.author) return 'author';
    if (t <= m.gold) return 'gold';
    if (t <= m.silver) return 'silver';
    if (t <= m.bronze) return 'bronze';
    return 'none';
  }

  function getNextTargetForTime(timeSec, cfg) {
    if (typeof TrackCatalog.getNextMedalTarget === 'function') {
      const nt = TrackCatalog.getNextMedalTarget(cfg?.id ?? cfg, timeSec);
      if (nt) return nt;
    }
    const m = getMedalsForTrack(cfg);
    const t = Number(timeSec);
    if (!Number.isFinite(t) || t <= 0) {
      return { tier: 'gold', label: getMedalLabelSafe('gold'), targetSec: m.gold };
    }
    if (t > m.bronze) return { tier: 'bronze', label: getMedalLabelSafe('bronze'), targetSec: m.bronze };
    if (t > m.silver) return { tier: 'silver', label: getMedalLabelSafe('silver'), targetSec: m.silver };
    if (t > m.gold) return { tier: 'gold', label: getMedalLabelSafe('gold'), targetSec: m.gold };
    if (t > m.author) return { tier: 'author', label: getMedalLabelSafe('author'), targetSec: m.author };
    return null;
  }

  function getTargetSplitsForTrack(cfg, targetSec, tier = 'gold') {
    if (typeof TrackCatalog.getTargetSplitTimes === 'function') {
      const res = TrackCatalog.getTargetSplitTimes(cfg?.id ?? cfg, targetSec);
      if (Array.isArray(res) && res.length > 0) return res;
    }
    const cps = Array.isArray(cfg?.checkpoints) ? cfg.checkpoints : [];
    const startZ = Number.isFinite(cfg?.startZ) ? cfg.startZ : 8;
    const finishZ = Number.isFinite(cfg?.finishZ) && cfg.finishZ > startZ ? cfg.finishZ : startZ + 1850;
    const span = Math.max(1, finishZ - startZ);
    const tSec = Number(targetSec) > 0 ? Number(targetSec) : getMedalsForTrack(cfg).gold;
    return cps.map((cpZ) => {
      const p = Math.max(0.05, Math.min(0.98, (cpZ - startZ) / span));
      return Math.round(tSec * p * 100) / 100;
    });
  }

  function getAllRecordsSafe() {
    const ids = TRACK_CATALOG.map((t) => t.id);
    if (ghostSystem && typeof ghostSystem.getAllTrackRecords === 'function') {
      try {
        const recs = ghostSystem.getAllTrackRecords(ids);
        if (recs && typeof recs === 'object') return recs;
      } catch {}
    }
    const out = {};
    for (const t of TRACK_CATALOG) {
      const pb = ghostSystem?.getSavedPBTime?.(t.id) ?? null;
      out[t.id] = {
        bestTimeSec: pb,
        bestMedal: pb ? evalMedalForTime(pb, t) : 'none',
      };
    }
    return out;
  }

  function computeActivePaceTarget(trackId) {
    const cfg = getTrackConfig(trackId);
    const medals = getMedalsForTrack(cfg);
    const pbInfo = ghostSystem?.getPB?.();
    const savedPb = ghostSystem?.getSavedPBTime?.(cfg.id);
    const pbSec = (typeof savedPb === 'number' && Number.isFinite(savedPb) && savedPb > 0)
      ? savedPb
      : (typeof pbInfo?.playerPbTimeSec === 'number' && pbInfo.playerPbTimeSec > 0 ? pbInfo.playerPbTimeSec : null);

    if (pbSec !== null && pbSec > medals.author) {
      const pbSplits = Array.isArray(pbInfo?.playerPbSplits) && pbInfo.playerPbSplits.length > 0
        ? pbInfo.playerPbSplits
        : getTargetSplitsForTrack(cfg, pbSec, 'gold');
      return {
        tier: evalMedalForTime(pbSec, cfg),
        label: 'PB',
        targetSec: pbSec,
        isPb: true,
        targetSplits: pbSplits,
        authorSplits: getTargetSplitsForTrack(cfg, medals.author, 'author'),
        refLabel: 'VS PB',
        medals,
      };
    }

    const nextTarget = pbSec !== null ? getNextTargetForTime(pbSec, cfg) : null;
    if (nextTarget) {
      const tTier = nextTarget.tier || 'gold';
      const tSec = Number(nextTarget.targetSec) || medals[tTier] || medals.gold;
      return {
        tier: tTier,
        label: nextTarget.label || getMedalLabelSafe(tTier),
        targetSec: tSec,
        isPb: false,
        targetSplits: getTargetSplitsForTrack(cfg, tSec, tTier),
        authorSplits: getTargetSplitsForTrack(cfg, medals.author, 'author'),
        refLabel: `VS ${nextTarget.label || getMedalLabelSafe(tTier)}`,
        medals,
      };
    }

    // Default first-run or post-Author target
    const isAuthorBeaten = pbSec !== null && pbSec <= medals.author;
    const tier = isAuthorBeaten ? 'author' : 'gold';
    const targetSec = isAuthorBeaten ? pbSec : medals.gold;
    const label = isAuthorBeaten ? 'PB' : getMedalLabelSafe('gold');
    return {
      tier,
      label,
      targetSec,
      isPb: isAuthorBeaten,
      targetSplits: isAuthorBeaten && Array.isArray(pbInfo?.playerPbSplits)
        ? pbInfo.playerPbSplits
        : getTargetSplitsForTrack(cfg, targetSec, tier),
      authorSplits: getTargetSplitsForTrack(cfg, medals.author, 'author'),
      refLabel: isAuthorBeaten ? 'VS PB' : `VS ${label}`,
      medals,
    };
  }

  function refreshTrackRecordsAndPace() {
    if (!ui) return;
    const records = getAllRecordsSafe();
    ui.updateTrackRecords?.(records, TRACK_CATALOG);
    activePaceTarget = computeActivePaceTarget(activeTrackId);
    ui.setPaceTarget?.(activePaceTarget);
  }

  function handlePhysicsSplitEvent(st) {
    const ev = st?.lastSplitEvent;
    if (!ev || !(ev.seq > lastHandledSplitSeq)) return;
    lastHandledSplitSeq = ev.seq;

    const cfg = getTrackConfig(activeTrackId);
    const totalSectors = Array.isArray(cfg?.checkpoints) && cfg.checkpoints.length > 0
      ? cfg.checkpoints.length
      : 5;
    const rawIdx = ev.sectorIndex ?? ev.index ?? 0;
    const idx = Math.max(0, Math.min(totalSectors - 1, Math.round(Number(rawIdx) || 0)));
    const splitTimeSec = Number.isFinite(Number(ev.timeSec))
      ? Number(ev.timeSec)
      : (Number.isFinite(Number(st?.elapsedSec)) ? Number(st.elapsedSec) : 0);

    if (!activePaceTarget) {
      activePaceTarget = computeActivePaceTarget(activeTrackId);
    }
    const targetSplits = activePaceTarget?.targetSplits || [];
    const authorSplits = activePaceTarget?.authorSplits || [];
    const refTime = Number(targetSplits[idx]);
    const fallbackRef = Number(getTargetSplitsForTrack(cfg, activePaceTarget?.targetSec || getMedalsForTrack(cfg).gold)[idx]);
    const effectiveRef = Number.isFinite(refTime) && refTime > 0 ? refTime : fallbackRef;
    const deltaSec = Number.isFinite(effectiveRef) && effectiveRef > 0
      ? (splitTimeSec - effectiveRef)
      : 0;

    const authorSplit = Number(authorSplits[idx]);
    const isAuthorPace = Number.isFinite(authorSplit) && authorSplit > 0 && splitTimeSec <= authorSplit;
    const sectorNames = Array.isArray(cfg?.sectorNames) ? cfg.sectorNames : DEFAULT_SECTOR_NAMES;
    const sectorName = ev.sectorName || sectorNames[idx] || '';

    runSplitTimes[idx] = splitTimeSec;
    runSplitDeltas[idx] = deltaSec;

    ui?.showSplitDelta?.({
      sectorIndex: idx,
      totalSectors,
      sectorName,
      deltaSec,
      splitTimeSec,
      refLabel: activePaceTarget?.refLabel || 'VS PB',
      isAuthorPace,
    });
    audioVfx?.playUiSfx?.(deltaSec <= 0 ? 'splitAhead' : 'splitBehind');
  }

  // Dynamic ground-height wrappers so VFX/audio always sample the active track
  const dynamicGetTerrainHeight = (x, z) => (track ? track.getTerrainHeight(x, z) : 0);
  const dynamicGetSurfaceY = (x, z) => (track ? track.getSurfaceAt(x, z).y : 0);

  function applyAtmosphere(cfg) {
    const atm = cfg?.atmosphere;
    if (!atm) return;
    const look = resolveAtmosphereLook(atm);

    activeSunDir.set(look.sunDir[0], look.sunDir[1], look.sunDir[2]).normalize();
    sunOffset.copy(activeSunDir).multiplyScalar(115);

    if (atm.sunColor !== undefined) sunLight.color.set(atm.sunColor);
    if (typeof atm.sunIntensity === 'number' && Number.isFinite(atm.sunIntensity)) {
      sunLight.intensity = atm.sunIntensity;
    }

    hemiLight.color.set(look.hemiSky);
    hemiLight.groundColor.set(look.hemiGround);
    hemiLight.intensity = look.hemiIntensity;
    fillLight.color.set(look.fillColor);
    fillLight.intensity = look.fillIntensity;
    fillLight.position.set(-activeSunDir.x * 52, 26, -activeSunDir.z * 52);
    if (typeof look.exposure === 'number' && Number.isFinite(look.exposure)) {
      renderer.toneMappingExposure = look.exposure;
    }

    if (atm.fogColor !== undefined) {
      scene.fog.color.set(atm.fogColor);
      scene.background.set(atm.fogColor);
    }
    if (typeof atm.fogDensity === 'number' && Number.isFinite(atm.fogDensity)) {
      // Scale catalog density per lighting preset to complement layered valley mist & aerial perspective
      const fogScale = Number.isFinite(look.fogDensityScale) ? look.fogDensityScale : 0.56;
      scene.fog.density = Math.max(0.00062, Math.min(0.00128, atm.fogDensity * fogScale));
    }

    backdrop?.setAtmosphere?.(atm);
    const skyU = backdrop?.skyDome?.material?.uniforms;
    if (skyU) {
      if (atm.skyTop !== undefined && skyU.zenithColor) {
        skyU.zenithColor.value.set(atm.skyTop);
      }
      if (atm.skyHorizon !== undefined && skyU.horizonColor) {
        skyU.horizonColor.value.set(atm.skyHorizon);
      }
      if (skyU.sunDir) {
        skyU.sunDir.value.copy(activeSunDir);
      }
    }

    terrainMaterial?.userData?.setSunDirection?.(activeSunDir);
    alpineGrass?.setAtmosphere?.(activeSunDir, sunLight.color);
    alpineScree?.setAtmosphere?.(activeSunDir);
    atmosphereVfx?.setSunDirection?.(activeSunDir);
    dustVfx?.setSunDirection?.(activeSunDir);
    dustVfx?.setAtmosphere?.(sunLight.color, scene.fog.color, activeSunDir);
    impactVfx?.setAtmosphere?.(sunLight.color, scene.fog.color, activeSunDir);
    atmosphereVfx?.setAtmosphere?.(sunLight.color, scene.fog.color, activeSunDir);
    scenery?.setSunDirection?.(activeSunDir, sunLight.color);
    postProcess?.setSplitTone?.(look.shadowTint, look.highlightTint);
    rebuildEnvMap(atm, look.envIntensity);
    markShadowMapDirty();
  }

  function applyTerrainMaterialToTrack(targetTrack) {
    if (!targetTrack || !terrainMaterial) return;
    if (typeof targetTrack.setTerrainMaterial === 'function') {
      targetTrack.setTerrainMaterial(terrainMaterial);
      return;
    }
    const terrainMesh =
      targetTrack.terrainMesh ||
      targetTrack.group?.getObjectByName?.('AlpineDownhillTerrainMesh');
    if (terrainMesh) {
      const oldMat = terrainMesh.material;
      terrainMesh.material = terrainMaterial;
      if (oldMat && oldMat !== terrainMaterial && typeof oldMat.dispose === 'function') {
        oldMat.dispose();
      }
    }
  }

  function loadTrack(nextTrackId) {
    const cfg = getTrackConfig(nextTrackId);
    activeTrackId = cfg.id;

    // 1. Cleanly dispose & remove previous world objects from scene
    if (courseTapeSystem) {
      disposeTrackGroupNonSharedGeometries(courseTapeSystem.group, sharedAssetGeometries);
      courseTapeSystem.dispose?.();
      if (courseTapeSystem.group) scene.remove(courseTapeSystem.group);
      courseTapeSystem = null;
    }
    courseTapeLayout = null;
    if (scenery) {
      disposeTrackGroupNonSharedGeometries(scenery.group, sharedAssetGeometries);
      scenery.dispose?.();
      if (scenery.group) scene.remove(scenery.group);
      scenery = null;
    }
    if (alpineBirds) {
      disposeTrackGroupNonSharedGeometries(alpineBirds.group, sharedAssetGeometries);
      alpineBirds.dispose?.();
      if (alpineBirds.group) scene.remove(alpineBirds.group);
      alpineBirds = null;
    }
    if (tvReplay?.isActive?.()) {
      tvReplay.stop();
      ui?.setTVReplayMode?.(false);
    }
    postProcess?.reset?.();
    if (v49World) {
      v49World.dispose?.();
      v49World = null;
    }
    if (backdrop) {
      disposeTrackGroupNonSharedGeometries(backdrop.group, sharedAssetGeometries);
      backdrop.dispose?.();
      if (backdrop.group) scene.remove(backdrop.group);
      backdrop = null;
    }
    if (track) {
      disposeTrackGroupNonSharedGeometries(track.group, sharedAssetGeometries);
      track.dispose?.();
      if (track.group) scene.remove(track.group);
      track = null;
    }

    // Dynamically ensure ample far-plane headroom for skyDome on long tracks (e.g., black-snake 1960m)
    const nextCameraFar = Math.max(2400, (cfg.courseLength || 1900) * 1.15 * 1.2);
    if (camera.far !== nextCameraFar) {
      camera.far = nextCameraFar;
      camera.updateProjectionMatrix();
      if (csmShadow?.camera) csmShadow.updateFrustums();
    }

    ragdollSystem?.reset?.();
    atmosphereVfx?.reset?.();
    dustVfx?.reset?.();
    impactVfx?.reset?.();
    trailSkidMarks?.reset?.();
    visorSplatter?.clear?.();
    bottomOutHitstopTimer = 0;
    bottomOutHitstopCooldown = 0;
    landingPulseCooldown = 0;
    whipSnapCooldown = 0;

    const preLook = resolveAtmosphereLook(cfg.atmosphere);
    activeSunDir.set(preLook.sunDir[0], preLook.sunDir[1], preLook.sunDir[2]).normalize();
    sunOffset.copy(activeSunDir).multiplyScalar(115);

    // 2. Build new track & apply shared procedural terrain material
    track = createDownhillTrack(THREE, trailAssets, {
      trackId: cfg.id,
      skipDefaultTerrainTextures: true,
    });
    applyTerrainMaterialToTrack(track);
    scene.add(track.group);

    // 3. Build alpine backdrop (including unified Living World sky dome) tuned to track bounds & atmosphere
    backdrop = createAlpineBackdrop(THREE, {
      getTerrainHeight: dynamicGetTerrainHeight,
      sunDirection: activeSunDir,
      track,
      courseLength: cfg.courseLength,
      finishZ: cfg.finishZ,
      terrainHalfWidth: cfg.terrainHalfWidth,
      atmosphere: cfg.atmosphere,
      includeSkyDome: true,
    });
    scene.add(backdrop.group);

    // 4. Build scenery dressing & course tape for this track
    scenery = createTrailSceneryDressing(THREE, track, {
      sceneryStyle: cfg.sceneryStyle,
      createFoliageTSL: isNodeRenderer ? createFoliageTSLMaterial : null,
    });
    scene.add(scenery.group);

    courseTapeLayout = buildCourseTapeLayout(track);
    courseTapeSystem = new CourseTapeSystem(THREE, courseTapeLayout, courseTapeAssets, {
      getTerrainHeight: dynamicGetTerrainHeight,
      onTapeTear: (_x, _y, _z, speedKmh) => {
        audioVfx?.triggerTapeTear?.(speedKmh);
      },
    });
    scene.add(courseTapeSystem.group);

    alpineBirds = createAlpineBirds(THREE, { quality: currentQuality });
    if (alpineBirds?.group) {
      scene.add(alpineBirds.group);
    }
    try {
      v49World = new V49WorldManager(THREE, scene, track, { quality: currentQuality });
    } catch (e) {
      console.error('[v49World] init error:', e);
    }

    // 5. Sync atmosphere lighting, fog, sky dome, sun direction & IBL
    applyAtmosphere(cfg);
    if (_enableGrass && !alpineGrass) {
      alpineGrass = new AlpineGPUGrassField(THREE, scene, {
        quality: currentQuality,
        sunDir: activeSunDir,
        sunColor: sunLight.color,
      });
    }
    alpineGrass?.onTrackLoaded?.(track, { sunDir: activeSunDir, sunColor: sunLight.color });
    if (_enableGrass && !alpineScree) {
      alpineScree = new AlpineShoulderScreeField(THREE, scene, {
        quality: currentQuality,
        sunDir: activeSunDir,
      });
    }
    alpineScree?.onTrackLoaded?.(track, { sunDir: activeSunDir });

    // 6. Update dependent subsystems with the new track reference
    if (physics) {
      if (typeof physics.setTrack === 'function') {
        physics.setTrack(track, track.startPose);
      } else {
        physics.track = track;
        physics.reset(track.startPose);
      }
      lastPhysicsState = physics.getState();
      syncVisualStateFromPhysics(lastPhysicsState);
    }

    if (ragdollSystem) {
      if (typeof ragdollSystem.setTrack === 'function') {
        ragdollSystem.setTrack(track);
      } else {
        ragdollSystem.track = track;
        ragdollSystem._track = track;
      }
    }

    if (audioVfx) {
      if (typeof audioVfx.setTrack === 'function') {
        audioVfx.setTrack(track);
      } else {
        audioVfx.track = track;
        audioVfx._track = track;
      }
    }

    if (atmosphereVfx) {
      atmosphereVfx.setTrack?.(track);
    }

    if (ghostSystem) {
      ghostSystem.setTrack?.(track, cfg.id);
    }

    bikeDirtLevel = 0;
    bikeRig?.resetDirt?.();
    bikeRig?.setDirtLevel?.(0);
    crashSlowMoTimer = 0;
    lastHandledCrashId = 0;
    lastHandledSplitSeq = 0;
    runSplitTimes = [];
    runSplitDeltas = [];

    const isUltraQuality = currentQuality === 'ultra';
    const hazeStrength = isUltraQuality ? 0.36 : (currentQuality === 'high' ? 0.28 : 0.0);
    postProcess?.setHazeStrength?.(hazeStrength);
    backdrop?.setQuality?.(currentQuality);
    if (isUltraQuality) {
      const maxAniso = (rendererCtx.maxAnisotropy || 4);
      const terrainMat =
        track?.terrainMaterial ||
        track?.terrainMesh?.material ||
        terrainMaterial;
      postProcess?.setUltraMode?.(true);
      terrainMat?.setUltraMode?.(true, maxAniso);
      backdrop?.setUltraMode?.(true);
      scenery?.setShadowQuality?.(currentQuality);
      courseTapeSystem?.setShadowQuality?.(currentQuality);
      atmosphereVfx?.setQuality?.(currentQuality);
      dustVfx?.setQuality?.(currentQuality);
      trailSkidMarks?.setQuality?.(currentQuality);
      visorSplatter?.setQuality?.(currentQuality);
    }

    if (ui) {
      ui.setOnTVReplay?.(() => enterTVReplay());
    applySettings(withQualityOverride(ui.getSettings?.()));
      ui.setActiveTrack?.(cfg, ghostSystem?.getSavedPBTime?.(cfg.id));
      refreshTrackRecordsAndPace();
    }

    if (bikeRig?.group && lastPhysicsState) {
      if (gameState === 'menu') {
        applyMenuGroundedBikeTransform(lastPhysicsState);
      } else {
        applyBikeTransform(lastPhysicsState, 0);
      }
      bikeRig.group.updateMatrixWorld(true);
    }

    if (renderer.shadowMap.enabled) {
      renderer.shadowMap.needsUpdate = true;
    }
    needsStaticRender = true;
    return cfg;
  }

  // Initial track boot (snow-capped peaks, forest, UCI course tape)
  loader?.setProgress(58, 'Посадка альпийского леса и разметки...');
  await yieldFrame();
  loadTrack(DEFAULT_TRACK_ID);

  // 6. Build APEX DH-29 Cyber-Rose Factory Bike + Matte Athletic DH Rider
  loader?.setProgress(74, 'Сборка велосипеда APEX DH-29...');
  await yieldFrame();
  bikeRig = buildDownhillBike(THREE);
  bikeRig.group = bikeRig.bikeRoot;
  bikeRig.group.rotation.order = 'YXZ';
  scene.add(bikeRig.group);
  if (isNodeRenderer) {
    const bikeTsl = applyBikeTSLPBRAndDirt(bikeRig);
    if (bikeTsl?.uTrailDirt) {
      bikeRig.setTrailDirtUniform?.(bikeTsl.uTrailDirt);
    }
    upgradeGroupSunsetRimTSL(bikeRig.group, { maxUpgrades: 6 });
  }

  // 7. Physics Engine & Holographic Ghost PB (+ organic Silver Reference Ghost)
  loader?.setProgress(88, 'Настройка физики, звука и призрака...');
  await yieldFrame();
  physics = new BikePhysicsEngine({
    track,
    startPose: track.startPose,
  });

  ragdollSystem = new RiderRagdollSystem(THREE, scene, track);

  const trackCheckpoints = track.manifest?.checkpoints ?? track.checkpoints;
  ghostSystem = new GhostReplaySystem(THREE, scene, {
    checkpoints: trackCheckpoints,
    track,
  });

  // Zero-GC obstacle/tree-trunk clearance callback for chase camera
  const _clearanceOut = { latPush: 0, distScale: 1, lift: 0 };
  function getObstacleClearance(bikeX, bikeY, bikeZ, baseEyeX, baseEyeY, baseEyeZ, rx, rz) {
    const colliders = typeof track.getColliders === 'function' ? track.getColliders() : null;
    if (!colliders || !colliders.length) return null;

    const sdx = baseEyeX - bikeX;
    const sdz = baseEyeZ - bikeZ;
    const segLenSq = sdx * sdx + sdz * sdz;
    if (segLenSq < 1e-4) return null;

    const minZ = (bikeZ < baseEyeZ ? bikeZ : baseEyeZ) - 3;
    const maxZ = (bikeZ > baseEyeZ ? bikeZ : baseEyeZ) + 3;
    let lo = 0;
    let hi = colliders.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((colliders[mid]?.z ?? -Infinity) < minZ) lo = mid + 1;
      else hi = mid;
    }

    let hit = false;
    let bestLatPush = 0;
    let bestDistScale = 1.0;
    let bestLift = 0;

    for (let i = lo; i < colliders.length; i++) {
      const c = colliders[i];
      if (!c) continue;
      if (c.z > maxZ) break;
      const cr = (c.radius || 0) + 0.55;
      if (cr <= 0.55) continue;

      const ox = c.x - bikeX;
      const oz = c.z - bikeZ;
      const tRaw = (ox * sdx + oz * sdz) / segLenSq;
      if (tRaw < -0.1 || tRaw > 1.08) continue;
      const t = tRaw < 0 ? 0 : tRaw > 1 ? 1 : tRaw;

      const px = bikeX + sdx * t;
      const pz = bikeZ + sdz * t;
      const dx = c.x - px;
      const dz = c.z - pz;
      const distSq = dx * dx + dz * dz;
      if (distSq >= cr * cr) continue;

      // Height check only after passing fast XZ sphere test
      const obsHeight = Number.isFinite(c.height) && c.height > 0
        ? c.height
        : (c.kind === 'tree' ? 12.0 : cr * 1.4);
      const obsGroundY = c.groundY !== undefined ? c.groundY : track.getTerrainHeight(c.x, c.z);
      if (bikeY > obsGroundY + obsHeight) continue;

      hit = true;
      const dist = Math.sqrt(distSq);
      const pen = cr - dist;
      const lat = dx * rx + dz * rz;
      const pushDir = lat >= 0 ? -1 : 1;
      const pushMag = Math.min(0.95, pen * 0.65);
      if (pushMag > Math.abs(bestLatPush)) {
        bestLatPush = pushDir * pushMag;
      }
      const ds = Math.max(0.55, t - 0.14);
      if (ds < bestDistScale) bestDistScale = ds;
      const liftVal = Math.min(0.75, pen * 0.35);
      if (liftVal > bestLift) bestLift = liftVal;
    }

    if (!hit) return null;
    _clearanceOut.latPush = bestLatPush;
    _clearanceOut.distScale = bestDistScale;
    _clearanceOut.lift = bestLift;
    return _clearanceOut;
  }

  // 8. Procedural Audio, Terrain-Cleared Chase/FPV Camera & Volumetric VFX Stack
  audioVfx = new BikeAudioAndVFX(THREE, scene, {
    enableLegacyRoost: false,
    getGroundHeight: dynamicGetSurfaceY,
    getObstacleClearance,
    track,
  });
  dustVfx = new TrailDustSprayVFX(THREE, scene, {
    pixelRatio: initialDpr,
    getGroundHeight: dynamicGetTerrainHeight,
    sunDirection: activeSunDir,
    sunColor: sunLight.color,
    fogColor: scene.fog.color,
    quality: currentQuality,
  });
  atmosphereVfx = new TrailAtmosphereVFX(THREE, scene, {
    getGroundHeight: dynamicGetTerrainHeight,
    sunDir: SUN_DIR,
  });
  impactVfx = new BikeImpactVFX(THREE, scene, {
    pixelRatio: initialDpr,
    getGroundHeight: dynamicGetTerrainHeight,
    sunDirection: SUN_DIR,
  });
  trailSkidMarks = createTrailSkidMarks(THREE, { quality: currentQuality });
  scene.add(trailSkidMarks.mesh);
  visorSplatter = createVisorSplatterVFX({
    quality: currentQuality,
    zIndex: '4',
    fpvActive: false,
  });

  const _photoTargetPos = new THREE.Vector3();
  const _photoTargetPose = { x: 0, y: 0, z: 0, yaw: 0, position: _photoTargetPos };
  function getPhotoTargetPose() {
    if (ragdollSystem?.isActive?.()) {
      const rp = ragdollSystem.getCameraPose?.();
      const pos = rp?.pelvisPos || rp?.chestPos || rp?.bikePos || bikeRig?.group?.position;
      if (pos) {
        _photoTargetPos.set(pos.x || 0, pos.y || 0, pos.z || 0);
      } else if (lastPhysicsState) {
        _photoTargetPos.set(lastPhysicsState.x || 0, lastPhysicsState.y || 0, lastPhysicsState.z || 0);
      }
      const hf = rp?.headForward;
      const yaw = (hf && (Math.abs(hf.x) > 1e-4 || Math.abs(hf.z) > 1e-4))
        ? Math.atan2(hf.x, hf.z)
        : (lastPhysicsState?.yaw ?? 0);
      _photoTargetPose.x = _photoTargetPos.x;
      _photoTargetPose.y = _photoTargetPos.y;
      _photoTargetPose.z = _photoTargetPos.z;
      _photoTargetPose.yaw = yaw;
      return _photoTargetPose;
    }
    const bp = bikeRig?.group?.position;
    if (bp) {
      _photoTargetPos.set(bp.x || 0, bp.y || 0, bp.z || 0);
    } else if (lastPhysicsState) {
      _photoTargetPos.set(lastPhysicsState.x || 0, lastPhysicsState.y || 0, lastPhysicsState.z || 0);
    }
    _photoTargetPose.x = _photoTargetPos.x;
    _photoTargetPose.y = _photoTargetPos.y;
    _photoTargetPose.z = _photoTargetPos.z;
    _photoTargetPose.yaw = (lastPhysicsState?.yaw ?? 0) + (lastPhysicsState?.isGrounded ? 0 : (lastPhysicsState?.airWhipAngle || 0));
    return _photoTargetPose;
  }

  photoMode = createPhotoModeController(THREE, {
    camera,
    domElement: renderer.domElement,
    getTargetPose: getPhotoTargetPose,
    getGroundHeight: dynamicGetSurfaceY,
  });

  // 9. Game Session State & Pre-Allocated Hot-Loop Objects (Zero-GC)
  const FIXED_DT = 1 / 60;
  const MAX_SUBSTEPS = 4;
  let simAccumulator = 0;

  let cameraMode = 'fpv'; // 'fpv' | 'chase'
  let isMuted = false;
  lastPhysicsState = physics.getState();
  needsStaticRender = false;
  let finishedSettled = false;
  let contextLost = false;
  let contextLostBanner = null;
  let disposed = false;
  let rafId = 0;

  const prevVisualState = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, airWhipAngle: 0, airRoll: 0, isGrounded: true };
  const currVisualState = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, airWhipAngle: 0, airRoll: 0, isGrounded: true };
  const interpVisualState = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, airWhipAngle: 0, airRoll: 0, isGrounded: true };

  function copyVisualPose(target, src) {
    if (!src) return;
    target.x = src.x || 0;
    target.y = src.y || 0;
    target.z = src.z || 0;
    target.yaw = src.yaw || 0;
    target.pitch = src.pitch || 0;
    target.roll = src.roll || 0;
    target.airWhipAngle = src.airWhipAngle || 0;
    target.airRoll = src.airRoll || 0;
    target.isGrounded = Boolean(src.isGrounded);
  }

  function lerpAngleShortest(a, b, t) {
    let diff = (b - a) % (Math.PI * 2);
    if (diff > Math.PI) diff -= Math.PI * 2;
    else if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  function interpolateVisualPose(out, prev, curr, alpha) {
    const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    out.x = prev.x + (curr.x - prev.x) * t;
    out.y = prev.y + (curr.y - prev.y) * t;
    out.z = prev.z + (curr.z - prev.z) * t;
    out.yaw = lerpAngleShortest(prev.yaw, curr.yaw, t);
    out.pitch = prev.pitch + (curr.pitch - prev.pitch) * t;
    out.roll = prev.roll + (curr.roll - prev.roll) * t;
    out.airWhipAngle = prev.airWhipAngle + (curr.airWhipAngle - prev.airWhipAngle) * t;
    out.airRoll = prev.airRoll + (curr.airRoll - prev.airRoll) * t;
    out.isGrounded = curr.isGrounded;
    return out;
  }

  function syncVisualStateFromPhysics(st) {
    copyVisualPose(prevVisualState, st);
    copyVisualPose(currVisualState, st);
    copyVisualPose(interpVisualState, st);
    simAccumulator = 0;
  }

  function suspendAudioSafe() {
    if (typeof audioVfx.setPaused === 'function') {
      audioVfx.setPaused(true);
    } else if (typeof audioVfx.setSuspended === 'function') {
      audioVfx.setSuspended(true);
    } else if (typeof audioVfx.suspend === 'function') {
      audioVfx.suspend();
    }
  }

  function resumeAudioSafe() {
    if (typeof audioVfx.setPaused === 'function') {
      audioVfx.setPaused(false);
    } else if (typeof audioVfx.setSuspended === 'function') {
      audioVfx.setSuspended(false);
    } else if (typeof audioVfx.resume === 'function') {
      audioVfx.resume();
    }
  }

  syncVisualStateFromPhysics(lastPhysicsState);

  const physInput = { steer: 0, pedal: 0, brake: 0, brakeFront: 0, brakeRear: 0, pump: 0, pumpHold: 0, drift: 0, manual: false };
  const finishCoastInput = { steer: 0, pedal: 0, brake: 0.45, brakeFront: 0.25, brakeRear: 0.45, pump: 0, pumpHold: 0, drift: 0 };
  // v36 Hardcore tactile camera feedback state (zero per-frame allocations)
  let camOffCamberRoll = 0;
  let camCasingDrop = 0;
  let camCasingPitch = 0;
  const _camRightVec = new THREE.Vector3();
  const _camFwdVec = new THREE.Vector3();
  const _camUpVec = new THREE.Vector3();
  const _camRollQuat = new THREE.Quaternion();
  const _camPitchQuat = new THREE.Quaternion();
  const postParams = {
    speedKmh: 0,
    isFpv: false,
    roostPulse: 0,
    impactPulse: 0,
    landingPulse: 0,
    dt: 0.016,
  };
  const bikeUpdateOpts = {
    speedKmh: 0,
    speed: 0,
    steerAngle: 0,
    forkCompress01: 0,
    rearCompress01: 0,
    forkCompression: 0,
    rearCompression: 0,
    frontSuspComp: 0,
    rearSuspComp: 0,
    bottomOutIntensity: 0,
    impactG: 0,
    barTwitch: 0,
    counterSteerBar: 0,
    brakeDive: 0,
    rearSlipAngle: 0,
    tireLoadFront: 0.5,
    tireLoadRear: 0.5,
    counterPumpSuccess: false,
    whipSnapIntensity: 0,
    wobbleAmp: 0,
    wobblePhase: 0,
    casingIntensity: 0,
    wetRootSlip: 0,
    brakeL: 0,
    brakeR: 0,
    gradePct: -14,
    gear: 5,
    pedaling: false,
    airWhipAngle: 0,
    airRoll: 0,
    scrubIntensity: 0,
    scrubActive: false,
    pitchError: 0,
    airborne: false,
    airTime: 0,
    leanAngle: 0,
    landingSquash: 0,
    speedMs: 0,
    frontBrake: 0,
    rearBrake: 0,
    pumpCompression: 0,
    landingImpact: 0,
  };

  const _tmpSunVec = new THREE.Vector3();
  const _tmpSunViewDir = new THREE.Vector3();
  const _tmpCamForward = new THREE.Vector3();

  function renderFrame(dtSec = 0.016) {
    const tvActive = Boolean(tvReplay?.isActive?.());
    const photoActiveNow = Boolean(photoMode?.isActive?.());
    const livePlaying = gameState === 'playing' && !tvActive && !photoActiveNow;
    postParams.speedKmh = livePlaying ? (lastPhysicsState?.speedKmh || 0) : 0;
    postParams.isFpv = livePlaying && cameraMode === 'fpv';
    postParams.dt = dtSec;
    camera.updateMatrixWorld();
    if ((currentQuality === 'medium' || currentQuality === 'high' || currentQuality === 'ultra') && postProcess?.setUltraSceneParams) {
      _tmpSunVec.copy(camera.position).addScaledVector(activeSunDir, 500);
      _tmpSunVec.project(camera);
      const sunScreenX = (_tmpSunVec.x + 1) * 0.5;
      const sunScreenY = (_tmpSunVec.y + 1) * 0.5;

      camera.getWorldDirection(_tmpCamForward);
      const sunDot = _tmpCamForward.dot(activeSunDir);
      const facing = (sunDot > 0.0 && _tmpSunVec.z <= 1.0)
        ? Math.max(0, Math.min(1, sunDot / 0.85))
        : 0.0;
      const offX = Math.max(0, Math.abs(sunScreenX - 0.5) - 0.55);
      const offY = Math.max(0, Math.abs(sunScreenY - 0.5) - 0.55);
      const screenFade = Math.max(0, 1.0 - Math.hypot(offX, offY) * 1.45);
      const sunVisible = facing * screenFade;

      _tmpSunViewDir.copy(activeSunDir).transformDirection(camera.matrixWorldInverse);
      const ragdollActive = Boolean(ragdollSystem?.isActive?.());
      let dofStrength = 0.0;
      let dofFocusDist = 6.0;
      let dofFocusRange = 4.0;
      if (currentQuality === 'high' || currentQuality === 'ultra') {
        if (photoActiveNow) {
          dofStrength = 0.75;
          dofFocusDist = 5.5;
          dofFocusRange = 3.5;
        } else if (gameState === 'menu') {
          dofStrength = 0.55;
          dofFocusDist = 4.6;
          dofFocusRange = 3.2;
        } else if (gameState === 'finished' || ragdollActive) {
          dofStrength = 0.55;
          dofFocusDist = 6.0;
          dofFocusRange = 4.0;
        }
      }
      const canopyShade = Math.max(0, Math.min(1, 1.0 - sunVisible * 1.15)) * 0.65;

      postProcess.setUltraSceneParams({
        sunScreenX,
        sunScreenY,
        sunVisible,
        sunViewDir: _tmpSunViewDir,
        sunDirWorld: activeSunDir,
        sunColor: sunLight.color,
        dofStrength,
        dofFocusDist,
        dofFocusRange,
        canopyShade,
        time: livingWorldTime,
      });
    }
    postProcess.render(scene, camera, postParams);
    postParams.roostPulse = 0;
    postParams.impactPulse = 0;
    postParams.landingPulse = 0;
  }

  function syncRiderVisibility() {
    const isPhoto = Boolean(photoMode && photoMode.isActive?.());
    const inFpvRide = !ragdollSystem.isActive() && !isPhoto && gameState === 'playing' && cameraMode === 'fpv';
    bikeRig.setRiderVisible?.(!ragdollSystem.isActive() && !inFpvRide);
    bikeRig.setFpvArmsVisible?.(inFpvRide);
  }

  function applyBikeTransform(st, extraY = 0) {
    if (!st || !bikeRig || !bikeRig.group) return;
    bikeRig.group.position.set(st.x, st.y + extraY, st.z);
    const whip = st.isGrounded ? 0 : (st.airWhipAngle || 0);
    const airRoll = st.isGrounded ? 0 : (st.airRoll || 0);
    bikeRig.group.rotation.set(-st.pitch, st.yaw + whip, -st.roll + whip * 0.45 - airRoll, 'YXZ');
  }

  // Dual-wheel terrain-sampled grounding for menu / idle showcase pose
  // (Prevents front wheel hover & rear wheel sink when physics.reset() initializes pitch = 0 on a slope)
  const MENU_HALF_WHEELBASE = 0.640; // Matches FRONT_AXLE_Z (+0.640) / REAR_AXLE_Z (-0.640)
  function sampleGroundY(x, z) {
    if (track && typeof track.getSurfaceAt === 'function') {
      return track.getSurfaceAt(x, z).y;
    }
    return track.getTerrainHeight(x, z);
  }
  function applyMenuGroundedBikeTransform(st) {
    if (!st || !bikeRig || !bikeRig.group) return;
    const yaw = st.yaw || 0;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const yFront = sampleGroundY(st.x + fx * MENU_HALF_WHEELBASE, st.z + fz * MENU_HALF_WHEELBASE);
    const yRear = sampleGroundY(st.x - fx * MENU_HALF_WHEELBASE, st.z - fz * MENU_HALF_WHEELBASE);
    const slopePitch = Math.atan2(yFront - yRear, MENU_HALF_WHEELBASE * 2);
    const yMid = 0.5 * (yFront + yRear);
    bikeRig.group.position.set(st.x, yMid, st.z);
    bikeRig.group.rotation.set(-slopePitch, yaw, 0, 'YXZ');
  }

  const _skidNormalTmp = new THREE.Vector3(0, 1, 0);
  function sampleTerrainNormal(x, z, out) {
    const e = 0.08;
    const hL = sampleGroundY(x - e, z);
    const hR = sampleGroundY(x + e, z);
    const hD = sampleGroundY(x, z - e);
    const hU = sampleGroundY(x, z + e);
    return out.set(hL - hR, 2 * e, hD - hU).normalize();
  }

  function updateV48Vfx(dt, st) {
    const safeDt = dt > 0 && dt < 0.25 ? dt : 0.016;
    if (_visorMudCd > 0) _visorMudCd = Math.max(0, _visorMudCd - safeDt);
    if (_visorDustCd > 0) _visorDustCd = Math.max(0, _visorDustCd - safeDt);
    if (_visorWaterCd > 0) _visorWaterCd = Math.max(0, _visorWaterCd - safeDt);

    const isPhoto = Boolean(photoMode && photoMode.isActive?.());
    const ragActive = Boolean(ragdollSystem && ragdollSystem.isActive?.());
    const liveFpv = gameState === 'playing' && cameraMode === 'fpv' && !ragActive && !isPhoto;

    // 1. Single-track 3D sculpted MTB rear-tire skid marks
    if (trailSkidMarks) {
      if (st && gameState === 'playing' && st.isGrounded && !st.crashed && !ragActive) {
        const speedKmh = Number(st.speedKmh) || 0;
        const rearBrake = Number(st.rearBrake) || 0;
        const slipAbs = Math.abs(Number(st.rearSlipAngle) || 0);
        const bermCarve = Number(st.bermCarveIntensity) || 0;
        const landImp = Number(st.landingImpact) || 0;
        const isCarving =
          speedKmh > 10 &&
          (rearBrake > 0.28 || slipAbs > 0.075 || bermCarve > 0.22 || landImp > 0.35);

        if (isCarving) {
          const yaw = st.yaw || 0;
          const dirX = Math.sin(yaw);
          const dirZ = Math.cos(yaw);
          // Rear wheel contact patch (single MTB track, 0.64m behind bike center)
          const rx = st.x - dirX * 0.64;
          const rz = st.z - dirZ * 0.64;
          const ry = sampleGroundY(rx, rz);
          const n = sampleTerrainNormal(rx, rz, _skidNormalTmp);
          const slipRatio = Math.max(0, Math.min(1, slipAbs * 2.4 + bermCarve * 0.55));
          const intensity = Math.max(
            0.35,
            Math.min(1.0, Math.max(rearBrake, slipRatio, bermCarve, landImp))
          );
          trailSkidMarks.addPoint(rx, ry, rz, n.x, n.y, n.z, dirX, dirZ, intensity, slipRatio, 0.14, landImp);
        } else {
          trailSkidMarks.endStrip();
        }
      } else {
        trailSkidMarks.endStrip();
      }
      trailSkidMarks.update(safeDt);
    }

    // 2. FPV Visor mud, alpine dust & refractive water droplets
    if (visorSplatter) {
      visorSplatter.setFpvActive(liveFpv);
      if (liveFpv && st && !st.crashed) {
        const speedKmh = Number(st.speedKmh) || 0;
        const rearBrake = Number(st.rearBrake) || 0;
        const slipAbs = Math.abs(Number(st.rearSlipAngle) || 0);
        const bermCarve = Number(st.bermCarveIntensity) || 0;
        const roostFactor = Math.max(rearBrake * 0.85, slipAbs * 2.2, bermCarve);
        const surf = st.surface || 'dirt';

        // Organic mud/loam kicks when carving berms or braking hard at speed
        if (st.isGrounded && speedKmh > 28 && roostFactor > 0.35 && _visorMudCd <= 0) {
          const pwr = Math.min(1, roostFactor * (speedKmh / 65));
          visorSplatter.emitMudSplatter(pwr, (Math.random() - 0.5) * 1.4);
          _visorMudCd = 0.65 + (1 - pwr) * 0.85;
        }
        // Subtle alpine dust veil at high speed on dry trail
        if (st.isGrounded && speedKmh > 46 && _visorDustCd <= 0) {
          visorSplatter.emitDustVeil(Math.min(1, (speedKmh - 42) / 48) * 0.55);
          _visorDustCd = 1.65;
        }
        // Occasional crisp mountain mist / creek water droplets at high speed
        if (speedKmh > 38 && _visorWaterCd <= 0 && (surf === 'mud' || surf === 'wet' || bermCarve > 0.45)) {
          visorSplatter.emitWaterSpray(0.55, 2);
          _visorWaterCd = 2.4;
        }
      }
      visorSplatter.update(safeDt, st ? (Number(st.speedKmh) || 0) : 0);
    }
  }

  function processV21ImpactTelemetry(dt, st) {
    if (bottomOutHitstopTimer > 0) bottomOutHitstopTimer = Math.max(0, bottomOutHitstopTimer - dt);
    if (bottomOutHitstopCooldown > 0) bottomOutHitstopCooldown = Math.max(0, bottomOutHitstopCooldown - dt);
    if (landingPulseCooldown > 0) landingPulseCooldown = Math.max(0, landingPulseCooldown - dt);
    if (whipSnapCooldown > 0) whipSnapCooldown = Math.max(0, whipSnapCooldown - dt);
    if (!st) return;

    const bottomOut = Number(st.bottomOutIntensity) || 0;
    const whipSnap = Number(st.whipSnapIntensity) || 0;

    if (!st.crashed && bottomOut > 0.82 && bottomOutHitstopCooldown <= 0) {
      bottomOutHitstopTimer = 0.042;
      bottomOutHitstopCooldown = 1.2;
    }

    if (bottomOut > 0.35 && landingPulseCooldown <= 0) {
      const clampedPulse = Math.max(0, Math.min(1, bottomOut));
      postProcess?.triggerLandingPulse?.(clampedPulse);
      if (visorSplatter && cameraMode === 'fpv' && gameState === 'playing' && !st.crashed) {
        visorSplatter.emitMudSplatter(clampedPulse * 0.9, (Math.random() - 0.5) * 1.2);
        visorSplatter.emitDustVeil(clampedPulse * 0.75);
      }
      postParams.landingPulse = Math.max(postParams.landingPulse, clampedPulse);
      landingPulseCooldown = 0.25;
    }

    if (whipSnap > 0.25 && whipSnapCooldown <= 0) {
      const bikePos = bikeRig?.group?.position || { x: st.x, y: st.y, z: st.z };
      impactVfx?.triggerWhipSnap?.(bikePos, Math.sign(st.rearSlipAngle || 1), whipSnap, st.surface || 'dirt');
      whipSnapCooldown = 0.30;
    }
  }

  function applyHardcoreCameraFeedback(dt, st, mode, ragdollActive = false) {
    if (!st || ragdollActive || !camera) return;
    const safeDt = dt > 0 && dt < 0.25 ? dt : 0.016;
    const isFpv = mode === 'fpv';

    // 1. High-frequency handlebar wobble micro-shake (X + roll)
    const wobbleAmp = Number(st.wobbleAmp) || 0;
    let wobbleRoll = 0;
    let wobbleX = 0;
    if (wobbleAmp > 0.15) {
      const wobblePhase = Number(st.wobblePhase) || 0;
      const gain = isFpv ? 0.022 : 0.012;
      const wSig = Math.sin(wobblePhase) * wobbleAmp;
      wobbleRoll = wSig * gain;
      wobbleX = wSig * (isFpv ? 0.018 : 0.010);
    }

    // 2. Short-landing / casing vertical drop + pitch impulse
    const casing = Number(st.casingIntensity) || 0;
    const targetDrop = casing > 0.01 ? Math.min(1, casing) * (isFpv ? 0.16 : 0.22) : 0;
    if (targetDrop > camCasingDrop) {
      camCasingDrop = targetDrop;
    } else {
      const dropDecay = Math.min(1, safeDt * 8.5);
      camCasingDrop += (targetDrop - camCasingDrop) * dropDecay;
    }
    const targetPitch = casing > 0.01 ? Math.min(1, casing) * (isFpv ? 0.048 : 0.028) : 0;
    if (targetPitch > camCasingPitch) {
      camCasingPitch = targetPitch;
    } else {
      const pitchDecay = Math.min(1, safeDt * 7.5);
      camCasingPitch += (targetPitch - camCasingPitch) * pitchDecay;
    }

    // 3. Delicate smoothed off-camber horizon tilt (~15% of offCamberRad)
    const rawOffCamber = Number(st.offCamberRad) || 0;
    const targetOffCamberRoll = Math.max(-0.18, Math.min(0.18, rawOffCamber * 0.15));
    const ocLerp = Math.min(1, safeDt * 5.2);
    camOffCamberRoll += (targetOffCamberRoll - camOffCamberRoll) * ocLerp;

    const totalRoll = wobbleRoll + camOffCamberRoll;
    if (Math.abs(wobbleX) > 1e-5 || Math.abs(camCasingDrop) > 1e-4) {
      _camRightVec.set(1, 0, 0).applyQuaternion(camera.quaternion);
      _camUpVec.set(0, 1, 0).applyQuaternion(camera.quaternion);
      if (Math.abs(wobbleX) > 1e-5) {
        camera.position.addScaledVector(_camRightVec, wobbleX);
      }
      if (Math.abs(camCasingDrop) > 1e-4) {
        camera.position.addScaledVector(_camUpVec, -camCasingDrop);
      }
    }
    if (Math.abs(totalRoll) > 1e-5) {
      _camFwdVec.set(0, 0, -1).applyQuaternion(camera.quaternion);
      _camRollQuat.setFromAxisAngle(_camFwdVec, totalRoll);
      camera.quaternion.premultiply(_camRollQuat);
    }
    if (Math.abs(camCasingPitch) > 1e-5) {
      _camRightVec.set(1, 0, 0).applyQuaternion(camera.quaternion);
      _camPitchQuat.setFromAxisAngle(_camRightVec, -camCasingPitch);
      camera.quaternion.premultiply(_camPitchQuat);
    }
  }

  function updateBikeRigFromState(dt, st, pedalingOverride = null) {
    bikeUpdateOpts.speedKmh = st.speedKmh;
    bikeUpdateOpts.speed = st.speed || (st.speedKmh || 0) / 3.6;
    bikeUpdateOpts.steerAngle = st.steerAngle;
    bikeUpdateOpts.forkCompress01 = st.forkCompression;
    bikeUpdateOpts.rearCompress01 = st.rearCompression;
    bikeUpdateOpts.forkCompression = st.forkCompression;
    bikeUpdateOpts.rearCompression = st.rearCompression;
    bikeUpdateOpts.frontSuspComp = Number(st.frontSuspComp ?? st.forkCompression) || 0;
    bikeUpdateOpts.rearSuspComp = Number(st.rearSuspComp ?? st.rearCompression) || 0;
    bikeUpdateOpts.bottomOutIntensity = Number(st.bottomOutIntensity) || 0;
    bikeUpdateOpts.impactG = Number(st.impactG) || 0;
    bikeUpdateOpts.barTwitch = Number(st.barTwitch) || 0;
    bikeUpdateOpts.counterSteerBar = Number(st.counterSteerBar) || 0;
    bikeUpdateOpts.brakeDive = Number(st.brakeDive) || 0;
    bikeUpdateOpts.rearSlipAngle = Number(st.rearSlipAngle) || 0;
    bikeUpdateOpts.tireLoadFront = st.tireLoadFront ?? 0.5;
    bikeUpdateOpts.tireLoadRear = st.tireLoadRear ?? 0.5;
    bikeUpdateOpts.counterPumpSuccess = Boolean(st.counterPumpSuccess);
    bikeUpdateOpts.whipSnapIntensity = Number(st.whipSnapIntensity) || 0;
    bikeUpdateOpts.wobbleAmp = Number(st.wobbleAmp) || 0;
    bikeUpdateOpts.wobblePhase = Number(st.wobblePhase) || 0;
    bikeUpdateOpts.casingIntensity = Number(st.casingIntensity) || 0;
    bikeUpdateOpts.wetRootSlip = Number(st.wetRootSlip) || 0;
    bikeUpdateOpts.brakeL = Number(st.brakeFront) || 0;
    bikeUpdateOpts.brakeR = Number(st.brakeRear) || 0;
    bikeUpdateOpts.frontBrake = bikeUpdateOpts.brakeL;
    bikeUpdateOpts.rearBrake = bikeUpdateOpts.brakeR;
    bikeUpdateOpts.speedMs = bikeUpdateOpts.speed;
    bikeUpdateOpts.pumpCompression = Number(st.pumpCompression ?? st.pumpHold ?? st.pump ?? 0) || 0;
    bikeUpdateOpts.gradePct = st.gradePct;
    bikeUpdateOpts.gear = st.gear;
    bikeUpdateOpts.pedaling = pedalingOverride !== null ? pedalingOverride : st.pedaling;
    bikeUpdateOpts.airWhipAngle = st.isGrounded ? 0 : (st.airWhipAngle || 0);
    bikeUpdateOpts.airRoll = st.isGrounded ? 0 : (st.airRoll || 0);
    bikeUpdateOpts.scrubIntensity = st.isGrounded ? 0 : (st.scrubIntensity || 0);
    bikeUpdateOpts.scrubActive = st.isGrounded ? false : Boolean(st.scrubActive);
    bikeUpdateOpts.pitchError = st.isGrounded ? 0 : (st.pitchError || 0);
    bikeUpdateOpts.airborne = !st.isGrounded;
    bikeUpdateOpts.airTime = st.isGrounded ? 0 : (st.airTime || 0);
    bikeUpdateOpts.leanAngle = st.roll || 0;
    const landImp = Number(st.landingImpact) || 0;
    bikeUpdateOpts.landingImpact = landImp;
    bikeUpdateOpts.landingSquash = landImp > 0.12 ? Math.min(1, landImp * 0.9) : 0;
    bikeRig.update(dt, bikeUpdateOpts);
    if (gameState === 'playing' && dt > 0) {
      const MAX_TRAIL_DIRT = 0.85;
      const spd = Math.max(0, Number(st.speed) || ((Number(st.speedKmh) || 0) / 3.6));
      const grounded = st.isGrounded !== false;
      const surf = typeof st.surface === 'string' ? st.surface.toLowerCase() : 'dirt';
      const mudRate = Math.max(0, Number(st.mudAccumRate) || 0);
      const slipMag = Math.abs(Number(st.rearSlipAngle) || 0);
      const rollMag = Math.abs(Number(st.roll) || 0);
      const roost = Math.max(0, Number(st.roostIntensity) || 0);

      let dirtDelta = 0;
      if (grounded && spd > 0.5) {
        const surfFactor = surf === 'offtrack' || surf === 'mud'
          ? 1.35
          : surf === 'wood' || surf === 'bridge'
            ? 0.18
            : surf === 'rock' || surf === 'rock_garden'
              ? 0.45
              : 1.0;
        const distMeters = spd * dt;
        // Baseline alpine dust/grime from distance covered (~0.00042 per meter -> builds steadily down a ~1800m run)
        dirtDelta += distMeters * 0.00042 * surfFactor;
        // Berm carving, leaning hard & roost kick grime onto downtube, fork & tires
        const carveFactor = Math.min(1.6, slipMag * 2.2 + Math.max(0, rollMag - 0.18) * 1.4 + roost * 0.9);
        if (carveFactor > 0.02) {
          dirtDelta += carveFactor * dt * 0.018 * surfFactor;
        }
      }
      // Wet/muddy/dusty surface rate from physics
      if (mudRate > 0) {
        dirtDelta += mudRate * dt * 0.028;
      }
      // Jump landing grime splash
      if (landImp > 0.18) {
        dirtDelta += Math.min(0.06, landImp * dt * 0.14);
      }

      if (dirtDelta > 0 && bikeDirtLevel < MAX_TRAIL_DIRT) {
        const prevDirt = bikeDirtLevel;
        const headroom = Math.max(0, 1.0 - bikeDirtLevel / MAX_TRAIL_DIRT);
        bikeDirtLevel = Math.min(MAX_TRAIL_DIRT, bikeDirtLevel + dirtDelta * (0.35 + 0.65 * headroom));
        if (bikeDirtLevel - prevDirt >= 0.0005 || bikeDirtLevel >= MAX_TRAIL_DIRT) {
          bikeRig.setDirtLevel?.(bikeDirtLevel);
        }
      }
      if (roost > postParams.roostPulse) postParams.roostPulse = roost;
      if (landImp > 0.25) {
        postParams.impactPulse = Math.min(1, Math.max(postParams.impactPulse, landImp));
      }
    }
    bikeRig.group.updateMatrixWorld(true);
  }

  function startRun() {
    if (photoMode?.isActive?.()) exitPhotoMode();
    ragdollSystem.reset();
    crashSlowMoTimer = 0;
    bottomOutHitstopTimer = 0;
    bottomOutHitstopCooldown = 0;
    landingPulseCooldown = 0;
    whipSnapCooldown = 0;
    camOffCamberRoll = 0;
    camCasingDrop = 0;
    camCasingPitch = 0;
    lastHandledCrashId = 0;
    lastHandledSplitSeq = 0;
    runSplitTimes = [];
    runSplitDeltas = [];
    ui.hideCrashOverlay?.();
    audioVfx.setSlowMoFactor?.(0);
    audioVfx.resetState(camera.fov);
    audioVfx.initAudio?.();
    audioVfx.unlockAudio?.();
    resumeAudioSafe();
    physics.reset(track.startPose);
    atmosphereVfx?.reset?.();
    dustVfx.reset?.();
    impactVfx.reset?.();
    trailSkidMarks?.reset?.();
    visorSplatter?.clear?.();
    postProcess?.reset?.();
    courseTapeSystem.reset?.();
    bikeDirtLevel = 0;
    bikeRig.resetDirt?.();
    bikeRig.setDirtLevel?.(0);
    bikeRig.resetAnim?.();
    ui.resetRun?.();
    refreshTrackRecordsAndPace();
    if (tvReplay?.isActive?.()) tvReplay.stop();
    v49World?.reset?.();
        ghostSystem.startRun();
    lastPhysicsState = physics.getState();
    syncVisualStateFromPhysics(lastPhysicsState);
    applyBikeTransform(lastPhysicsState, 0);
    bikeRig.group.updateMatrixWorld(true);
    finishedSettled = false;
    needsStaticRender = false;
    gameState = 'playing';
    markShadowMapDirty();
    lastTime = performance.now();
    syncRiderVisibility();
    ui.hideStartScreen();
    ui.hideFinishScreen();
    ui.hidePauseScreen?.();
    ui.setCameraModeLabel(cameraMode);
  }

  function restartFullRunFromCrash() {
    ragdollSystem.reset();
    crashSlowMoTimer = 0;
    ui.hideCrashOverlay?.();
    startRun();
  }

  function pauseGame() {
    if (gameState !== 'playing') return;
    suspendAudioSafe();
    visorSplatter?.setFpvActive?.(false);
    gameState = 'paused';
    simAccumulator = 0;
    needsStaticRender = true;
    ui.showPauseScreen?.();
  }

  function resumeGame() {
    if (photoMode?.isActive?.()) exitPhotoMode();
    if (gameState !== 'paused') return;
    gameState = 'playing';
    simAccumulator = 0;
    needsStaticRender = false;
    lastTime = performance.now();
    audioVfx.initAudio?.();
    audioVfx.unlockAudio?.();
    resumeAudioSafe();
  }

  function enterPhotoMode() {
    if (!photoMode || photoMode.isActive?.()) return;
    if (gameState === 'playing') {
      pauseGame();
    }
    if (bikeRig?.group) bikeRig.group.visible = true;
    bikeRig?.setFpvArmsVisible?.(false);
    if (ragdollSystem?.isActive?.()) {
      ragdollSystem.setHeadVisible?.(true);
    } else {
      bikeRig?.setRiderVisible?.(true);
    }
    visorSplatter?.setFpvActive?.(false);
    visorSplatter?.clear?.();
    photoMode.enter?.();
    ui?.setPhotoModeActive?.(true, photoMode.getParams?.());
    markShadowMapDirty();
    needsStaticRender = true;
  }

  tvReplay = new TVReplayController(THREE, camera, {
    onExit: () => {
      ui?.setTVReplayMode?.(false);
      if (gameState === 'finished') {
        ui?.setFinishOverlayVisible?.(true);
      } else {
        ui?.setFinishOverlayVisible?.(false);
      }
      syncRiderVisibility();
      if (lastPhysicsState) {
        if (gameState === 'menu') {
          applyMenuGroundedBikeTransform(lastPhysicsState);
        } else {
          applyBikeTransform(lastPhysicsState, 0);
        }
        bikeRig?.group?.updateMatrixWorld?.(true);
      }
      postProcess?.reset?.();
      markShadowMapDirty();
      needsStaticRender = true;
    },
  });

  function enterTVReplay() {
    if (!tvReplay || !track) return;
    if (photoMode?.isActive?.()) exitPhotoMode();
    visorSplatter?.setFpvActive?.(false);
    visorSplatter?.clear?.();
    postProcess?.reset?.();
    ui?.hideStartScreen?.();
    ui?.setFinishOverlayVisible?.(false);
    ui?.setTVReplayMode?.(true);
    if (bikeRig?.group) bikeRig.group.visible = true;
    bikeRig?.setRiderVisible?.(true);
    bikeRig?.setFpvArmsVisible?.(false);
    const samples = ghostSystem?.getLastRunSamples?.() || null;
    tvReplay.start(samples, track, {
      trackName: track?.config?.name || 'ROSELINE STAGE',
      finishTimeSec: Number(lastPhysicsState?.finishTimeSec ?? lastPhysicsState?.elapsedSec ?? 0),
      bikeGroup: bikeRig?.group || null,
    });
    lastTime = performance.now();
  }

  function exitPhotoMode() {
    if (!photoMode || !photoMode.isActive?.()) return;
    photoMode.exit?.();
    syncRiderVisibility();
    if (ragdollSystem?.isActive?.()) {
      ragdollSystem.setHeadVisible?.(cameraMode !== 'fpv');
    }
    ui?.setPhotoModeActive?.(false);
    markShadowMapDirty();
    needsStaticRender = true;
  }

  function returnToMenu() {
    if (photoMode?.isActive?.()) exitPhotoMode();
    ragdollSystem.reset();
    crashSlowMoTimer = 0;
    bottomOutHitstopTimer = 0;
    bottomOutHitstopCooldown = 0;
    landingPulseCooldown = 0;
    whipSnapCooldown = 0;
    lastHandledCrashId = 0;
    lastHandledSplitSeq = 0;
    runSplitTimes = [];
    runSplitDeltas = [];
    ui.hideCrashOverlay?.();
    audioVfx.setSlowMoFactor?.(0);
    audioVfx.resetState(48);
    suspendAudioSafe();
    physics.reset(track.startPose);
    atmosphereVfx?.reset?.();
    dustVfx.reset?.();
    impactVfx.reset?.();
    trailSkidMarks?.reset?.();
    visorSplatter?.setFpvActive?.(false);
    visorSplatter?.clear?.();
    postProcess?.reset?.();
    courseTapeSystem.reset?.();
    bikeDirtLevel = 0;
    bikeRig.resetDirt?.();
    bikeRig.setDirtLevel?.(0);
    bikeRig.resetAnim?.();
    ui.resetRun?.();
    refreshTrackRecordsAndPace();
    if (tvReplay?.isActive?.()) tvReplay.stop();
        ghostSystem.stopRun?.();
    lastPhysicsState = physics.getState();
    syncVisualStateFromPhysics(lastPhysicsState);
    applyMenuGroundedBikeTransform(lastPhysicsState);
    bikeRig.group.updateMatrixWorld(true);
    finishedSettled = false;
    needsStaticRender = false;
    gameState = 'menu';
    markShadowMapDirty();
    lastTime = performance.now();
    syncRiderVisibility();
    ui.hideFinishScreen();
    ui.hidePauseScreen?.();
    ui.showStartScreen();
  }

  // Safe reposition on R: preserves elapsedSec, splits & PB integrity (unless crashed/ragdolling -> full restart)
  function resetBikeToTrail() {
    if (gameState !== 'playing') return;
    if (lastPhysicsState?.crashed || ragdollSystem.isActive()) {
      restartFullRunFromCrash();
      return;
    }
    const st = physics.getState();
    const safeZ = Math.max(track.startZ ?? 8, Math.min(track.finishZ - 5, st.z));
    const center = track.getTrackCenterAtZ(safeZ);
    const surf = track.getSurfaceAt(center.cx, safeZ);
    const pose = {
      x: center.cx,
      y: surf.y + 0.05,
      z: safeZ,
      yaw: center.yaw,
    };
    if (typeof physics.reposition === 'function') {
      physics.reposition(pose, 7.5);
    } else {
      physics.reset(pose);
    }
    if (st.z > 14) {
      physics.addTimePenalty?.(1.5);
      ui.showCallout?.('СБРОС +1.5 С');
    }
    audioVfx.resetState(camera.fov);
    lastPhysicsState = physics.getState();
    syncVisualStateFromPhysics(lastPhysicsState);
    applyBikeTransform(lastPhysicsState, 0);
    bikeRig.group.updateMatrixWorld(true);
    markShadowMapDirty();
  }

  function toggleCamera() {
    cameraMode = cameraMode === 'fpv' ? 'chase' : 'fpv';
    ui.setCameraModeLabel(cameraMode);
    syncRiderVisibility();
    if (cameraMode !== 'fpv' || gameState !== 'playing') {
      visorSplatter?.setFpvActive?.(false);
    }
    if (ragdollSystem.isActive()) {
      ragdollSystem.setHeadVisible(cameraMode !== 'fpv');
    }
    markShadowMapDirty();
  }

  function toggleAudio() {
    isMuted = !isMuted;
    audioVfx.setMuted(isMuted);
    ui.setMuted(isMuted);
  }

  // Live settings state & handler
  let showFpsEnabled = false;
  let fpsAccumTime = 0;
  let fpsFrameCount = 0;

  function applySettings(s) {
    if (!s || typeof s !== 'object') return;

    const quality = s.quality ?? s.graphicsQuality;
    if (quality === 'low' || quality === 'medium' || quality === 'high' || quality === 'ultra') {
      currentQuality = quality;
      const isUltra = quality === 'ultra';
      if (quality === 'low') {
        currentMaxDpr = 1.0;
      } else if (quality === 'medium') {
        currentMaxDpr = isMobileLike ? 1.25 : 1.5;
      } else if (isUltra) {
        currentMaxDpr = isMobileLike ? 1.75 : 2.0;
      } else {
        currentMaxDpr = isMobileLike ? 1.5 : 2.0;
      }
      const dpr = Math.min(window.devicePixelRatio || 1, currentMaxDpr);
      renderer.setPixelRatio(dpr);
      renderer.setSize(Math.max(1, window.innerWidth), Math.max(1, window.innerHeight));
      dustVfx.setPixelRatio?.(dpr);
      impactVfx.setPixelRatio?.(dpr);
      postProcess.resize(Math.max(1, window.innerWidth), Math.max(1, window.innerHeight), dpr);

      const targetShadowMapSize = isUltra ? (isMobileLike ? 2048 : 4096) : baseShadowMapSize;
      const targetShadowExtent = isUltra ? baseShadowExtent * 1.2 : baseShadowExtent;
      const targetShadowRadius = isUltra ? 2.6 : baseShadowRadius;
      if (shadowMapSize !== targetShadowMapSize && !isNodeRenderer) {
        shadowMapSize = targetShadowMapSize;
        sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
        if (sunLight.shadow.map) {
          sunLight.shadow.map.dispose();
          sunLight.shadow.map = null;
        }
      }
      if (shadowExtent !== targetShadowExtent && !isNodeRenderer) {
        shadowExtent = targetShadowExtent;
        sunLight.shadow.camera.left = -shadowExtent;
        sunLight.shadow.camera.right = shadowExtent;
        sunLight.shadow.camera.top = shadowExtent;
        sunLight.shadow.camera.bottom = -shadowExtent;
        sunLight.shadow.camera.updateProjectionMatrix();
      }
      shadowTexelWorld = (shadowExtent * 2) / shadowMapSize;
      sunLight.shadow.radius = targetShadowRadius;
      if (csmShadow?.lights) {
        for (const l of csmShadow.lights) {
          if (l?.shadow) l.shadow.radius = targetShadowRadius;
        }
      }

      const maxAniso = (rendererCtx.maxAnisotropy || 4);
      const terrainMat =
        track?.terrainMaterial ||
        track?.terrainMesh?.material ||
        terrainMaterial;
      terrainMat?.setUltraMode?.(isUltra, maxAniso);
      terrainMat?.setQuality?.(quality);
      backdrop?.setUltraMode?.(isUltra);
      backdrop?.setQuality?.(quality);
      scenery?.setShadowQuality?.(quality);
      courseTapeSystem?.setShadowQuality?.(quality);
      atmosphereVfx?.setQuality?.(quality);
      trailSkidMarks?.setQuality?.(quality);
      visorSplatter?.setQuality?.(quality);
      alpineBirds?.setQuality?.(quality);
      v49World?.setQuality?.(quality);
      alpineGrass?.setQuality?.(quality);
      alpineScree?.setQuality?.(quality);
      postProcess?.setQuality?.(quality);
      postProcess?.setSsaoEnabled?.(quality === 'high' || quality === 'ultra');
      postProcess?.setHazeStrength?.(isUltra ? 0.36 : (quality === 'high' ? 0.28 : 0.0));
      dustVfx?.setQuality?.(quality);
      dustVfx?.setSunbeamIntensity?.(isUltra ? 1.35 : (quality === 'high' ? 1.15 : (quality === 'medium' ? 0.85 : 0.40)));
      markShadowMapDirty();
    }

    const postAllowed = quality !== 'low';
    if (s.postProcess !== undefined || !postAllowed) {
      postProcess.setEnabled(postAllowed && Boolean(s.postProcess !== false));
    }

    const shadowsEnabled = s.shadows !== false && quality !== 'low';
    if (renderer.shadowMap.enabled !== shadowsEnabled || sunLight.castShadow !== shadowsEnabled) {
      renderer.shadowMap.enabled = shadowsEnabled;
      sunLight.castShadow = shadowsEnabled;
      renderer.shadowMap.needsUpdate = true;
    }

    if (typeof s.fov === 'number' && Number.isFinite(s.fov)) {
      const clampedFov = Math.max(65, Math.min(105, s.fov));
      audioVfx.setBaseFov?.(clampedFov);
    }

    const ambientVol = s.natureVolume ?? s.ambientVolume;
    const sfxVol = s.bikeVolume ?? s.sfxVolume;
    if (s.masterVolume !== undefined || ambientVol !== undefined || sfxVol !== undefined) {
      audioVfx.setAudioSettings?.({
        masterVolume: s.masterVolume,
        ambientVolume: ambientVol,
        sfxVolume: sfxVol,
      });
    }

    const ghostOn = s.ghostEnabled ?? s.showGhost;
    if (ghostOn !== undefined) {
      ghostSystem.setVisible?.(ghostOn !== false);
    }

    const camPref = s.cameraMode ?? s.defaultCamera;
    if ((camPref === 'fpv' || camPref === 'chase') && camPref !== cameraMode) {
      cameraMode = camPref;
      audioVfx.setCameraMode?.(camPref);
      ui.setCameraModeLabel?.(camPref);
      syncRiderVisibility();
      if (ragdollSystem.isActive()) {
        ragdollSystem.setHeadVisible(cameraMode !== 'fpv');
      }
      if (gameState === 'paused') {
        audioVfx._updateCamera?.(0.016, lastPhysicsState, bikeRig, camera, cameraMode);
        camera.updateProjectionMatrix();
        needsStaticRender = true;
      }
    }

    if (s.showFps !== undefined) {
      showFpsEnabled = Boolean(s.showFps);
      fpsAccumTime = 0;
      fpsFrameCount = 0;
      if (!showFpsEnabled) {
        ui.setFps?.(null);
      }
    }

    if (gameState === 'paused' || finishedSettled) {
      needsStaticRender = true;
    }
  }

  // 10. Ultra-Minimalist Pink Motorsport UI, Pause Menu & Mobile Touch Controls
  let audioPreloadStarted = false;
  function unlockAndPreloadAudio() {
    if (!audioVfx) return;
    audioVfx.ensureAudio?.();
    if (typeof audioVfx.unlockAudio === 'function') {
      audioVfx.unlockAudio();
    } else if (typeof audioVfx.unlock === 'function') {
      audioVfx.unlock();
    }
    const ctx = audioVfx.ctx || audioVfx._ctx || null;
    if (!audioPreloadStarted && audioVfx.sampleBank && ctx && typeof audioVfx.sampleBank.preload === 'function') {
      audioPreloadStarted = true;
      Promise.resolve(audioVfx.sampleBank.preload(ctx)).catch(() => {
        audioPreloadStarted = false;
      });
    }
  }
  const AUDIO_UNLOCK_EVENTS = ['pointerdown', 'touchstart', 'keydown'];
  const MAX_AUDIO_UNLOCK_ATTEMPTS = 8;
  let audioUnlockAttempts = 0;
  let audioUnlockListenersAttached = true;

  function detachAudioUnlockListeners() {
    if (!audioUnlockListenersAttached) return;
    audioUnlockListenersAttached = false;
    for (let i = 0; i < AUDIO_UNLOCK_EVENTS.length; i++) {
      window.removeEventListener(AUDIO_UNLOCK_EVENTS[i], onFirstUserInteraction);
    }
  }

  function isAudioUnlocked() {
    if (!audioVfx) return false;
    if (typeof audioVfx.isUnlocked === 'function' && audioVfx.isUnlocked()) return true;
    const ctx = audioVfx.ctx || audioVfx._ctx || null;
    return Boolean(ctx && ctx.state === 'running');
  }

  function onFirstUserInteraction() {
    audioUnlockAttempts += 1;
    unlockAndPreloadAudio();
    if (isAudioUnlocked() || audioUnlockAttempts >= MAX_AUDIO_UNLOCK_ATTEMPTS) {
      detachAudioUnlockListeners();
    }
  }

  for (let i = 0; i < AUDIO_UNLOCK_EVENTS.length; i++) {
    window.addEventListener(AUDIO_UNLOCK_EVENTS[i], onFirstUserInteraction, { passive: true });
  }

  const activeCfg = getTrackConfig(activeTrackId);
  ui = new PinkTrailUI({
    tracks: TRACK_CATALOG,
    activeTrackId,
    onSelectTrack: (id) => {
      if (id !== activeTrackId) {
        loadTrack(id);
        if (gameState !== 'menu') startRun();
      }
    },
    onStart: startRun,
    onRestart: startRun,
    onToggleCamera: toggleCamera,
    onToggleAudio: toggleAudio,
    onResetBike: resetBikeToTrail,
    onPause: pauseGame,
    onResume: resumeGame,
    onMenu: returnToMenu,
    onCrashRestart: () => restartFullRunFromCrash(),
    onEnterPhotoMode: enterPhotoMode,
    onExitPhotoMode: exitPhotoMode,
    onPhotoPreset: (preset) => {
      if (!photoMode?.setPreset?.(preset)) return;
      ui?.setPhotoModeActive?.(true, { ...(photoMode.getParams?.() || {}), preset });
    },
    onPhotoParamChange: (params) => {
      if (!params || !photoMode) return;
      if (params.preset) {
        if (photoMode.setPreset?.(params.preset)) {
          ui?.setPhotoModeActive?.(true, { ...(photoMode.getParams?.() || {}), preset: params.preset });
        }
        return;
      }
      photoMode.setParams?.(params);
    },
    onPhotoCapture: () => photoMode?.capturePng?.(renderer, () => renderFrame(0), 'apex-dh29-photo.png'),
    onSettingsChange: (s) => applySettings(s),
    onTVReplay: () => enterTVReplay(),
    onUiSound: (kind) => {
      unlockAndPreloadAudio();
      audioVfx?.playUiSfx?.(kind);
    },
    goldThresholdSec: activeCfg.goldSec,
    silverThresholdSec: activeCfg.silverSec,
    bestTimeSec: ghostSystem.getSavedPBTime?.(activeTrackId) ?? ghostSystem.getPB()?.playerPbTimeSec ?? null,
  });
  ui.setActiveTrack?.(activeCfg, ghostSystem.getSavedPBTime?.(activeTrackId));
  ui.setOnTVReplay?.(() => enterTVReplay());
  refreshTrackRecordsAndPace();
  ui.setMuted(isMuted);
  applySettings(withQualityOverride(ui.getSettings?.()));
  ui.setCameraModeLabel(cameraMode);
  ui.showStartScreen();
  syncRiderVisibility();

  function onPhotoModeKeyDown(e) {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    if (e.code === 'KeyP') {
      if (photoMode?.isActive?.()) {
        e.preventDefault();
        e.stopPropagation();
        exitPhotoMode();
      } else if (gameState === 'playing' || gameState === 'paused' || gameState === 'finished') {
        e.preventDefault();
        e.stopPropagation();
        enterPhotoMode();
      }
    } else if (e.code === 'Escape' && photoMode?.isActive?.()) {
      e.preventDefault();
      e.stopPropagation();
      exitPhotoMode();
    }
  }
  window.addEventListener('keydown', onPhotoModeKeyDown, true);

  // Place bike flush on start pose for live 3D menu showcase
  applyMenuGroundedBikeTransform(lastPhysicsState);
  bikeRig.group.updateMatrixWorld(true);

  // WebGL context loss / restore handlers
  function hideContextLostBanner() {
    if (contextLostBanner && contextLostBanner.parentNode) {
      contextLostBanner.parentNode.removeChild(contextLostBanner);
    }
    contextLostBanner = null;
  }

  function showContextLostBanner() {
    if (contextLostBanner) return;
    const banner = document.createElement('div');
    banner.setAttribute('role', 'status');
    banner.style.cssText =
      'position:fixed;left:50%;top:18px;transform:translateX(-50%);padding:10px 18px;' +
      'border:1px solid rgba(224,74,130,0.55);border-radius:6px;background:rgba(18,22,28,0.94);' +
      'color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;font-size:13px;z-index:9998;pointer-events:none;';
    banner.textContent = 'Контекст WebGL потерян — игра приостановлена, ожидание восстановления…';
    container.appendChild(banner);
    contextLostBanner = banner;
  }

  let wasPlayingBeforeContextLoss = false;
  function onContextLost(e) {
    e.preventDefault();
    contextLost = true;
    wasPlayingBeforeContextLoss = gameState === 'playing';
    pauseGame();
    suspendAudioSafe();
    showContextLostBanner();
  }
  function onContextRestored() {
    contextLost = false;
    hideContextLostBanner();
    lastTime = performance.now();
    simAccumulator = 0;
    const currentDpr = Math.min(window.devicePixelRatio || 1, currentMaxDpr);
    const restoredAtm = getTrackConfig(activeTrackId)?.atmosphere;
    rebuildEnvMap(restoredAtm, resolveAtmosphereLook(restoredAtm).envIntensity);
    postProcess.handleContextRestored?.();
    dustVfx.setPixelRatio?.(currentDpr);
    impactVfx.setPixelRatio?.(currentDpr);
    if (renderer.shadowMap.enabled) {
      renderer.shadowMap.needsUpdate = true;
    }
    needsStaticRender = true;
    showRuntimeToast(
      container,
      wasPlayingBeforeContextLoss
        ? 'WebGL восстановлен — нажмите «Продолжить»'
        : 'Контекст WebGL восстановлен',
      true
    );
    wasPlayingBeforeContextLoss = false;
  }
  if (!rendererCtx.isWebGPU) {
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);
  }

  // Lightweight post-boot runtime error toast
  let lastToastAt = 0;
  function onRuntimeError(e) {
    const now = performance.now();
    if (now - lastToastAt < 3000) return;
    lastToastAt = now;
    const msg = e?.message || e?.error?.message || 'Ошибка выполнения';
    showRuntimeToast(container, msg);
  }
  window.addEventListener('error', onRuntimeError);

  // Resize + iOS orientationchange debounce
  let orientTimer = null;
  function onResize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, currentMaxDpr);
    renderer.setPixelRatio(dpr);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (csmShadow?.camera) {
      csmShadow.updateFrustums();
    }
    renderer.setSize(w, h);
    dustVfx.setPixelRatio?.(dpr);
    impactVfx.setPixelRatio?.(dpr);
    postProcess.resize(w, h, dpr);
    visorSplatter?.resize?.();
    if (gameState === 'paused' || finishedSettled) {
      needsStaticRender = true;
    }
  }
  function onOrientationChange() {
    if (orientTimer) clearTimeout(orientTimer);
    orientTimer = setTimeout(onResize, 180);
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onOrientationChange);

  // Tab visibility lifecycle (pause simulation + suspend Web Audio when hidden)
  function onVisibilityChange() {
    if (document.hidden) {
      pauseGame();
      suspendAudioSafe();
    } else {
      lastTime = performance.now();
      simAccumulator = 0;
      if (gameState === 'playing') {
        resumeAudioSafe();
      }
    }
  }
  document.addEventListener('visibilitychange', onVisibilityChange);

  // Centralized GPU/VRAM teardown bound to pagehide
  function dispose() {
    if (disposed) return;
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (orientTimer) clearTimeout(orientTimer);
    if (runtimeToastTimer) {
      clearTimeout(runtimeToastTimer);
      runtimeToastTimer = null;
    }
    hideContextLostBanner();
    window.removeEventListener('pointerdown', onFirstUserInteraction);
    window.removeEventListener('touchstart', onFirstUserInteraction);
    window.removeEventListener('keydown', onFirstUserInteraction);
    window.removeEventListener('keydown', onPhotoModeKeyDown, true);
    window.removeEventListener('error', onRuntimeError);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('orientationchange', onOrientationChange);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
    if (!rendererCtx.isWebGPU) {
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost, false);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored, false);
    }

    audioVfx.dispose?.();
    dustVfx.dispose?.();
    atmosphereVfx.dispose?.();
    impactVfx.dispose?.();
    trailSkidMarks?.dispose?.();
    visorSplatter?.dispose?.();
    photoMode?.dispose?.();
    tvReplay?.dispose?.();
    v49World?.dispose?.();
    alpineGrass?.dispose?.();
    alpineGrass = null;
    alpineScree?.dispose?.();
    alpineScree = null;
    if (csmShadow && sunLight.parent) {
      try { csmShadow.dispose(); } catch (_) {}
    }
    csmShadow = null;
    if (alpineBirds) {
      disposeTrackGroupNonSharedGeometries(alpineBirds.group, sharedAssetGeometries);
      alpineBirds.dispose?.();
    }
    ragdollSystem.dispose?.();
    ghostSystem.dispose?.();
    if (courseTapeSystem) {
      disposeInstancedMeshes(courseTapeSystem.group);
      courseTapeSystem.dispose?.();
    }
    courseTapeAssets.dispose?.();
    if (scenery) {
      disposeInstancedMeshes(scenery.group);
      scenery.dispose?.();
    }
    if (backdrop) {
      disposeInstancedMeshes(backdrop.group);
      backdrop.dispose?.();
    }
    alpineTerrainMatBundle?.dispose?.();
    ui.dispose?.();
    if (track) {
      disposeInstancedMeshes(track.group);
      if (typeof track.dispose === 'function') track.dispose();
      else disposeObject3DTree(track.group);
    }
    if (typeof bikeRig?.dispose === 'function') {
      bikeRig.dispose();
    } else {
      disposeObject3DTree(bikeRig?.group);
    }
    trailAssets?.dispose?.();
    if (envRT) {
      envRT.dispose();
      envRT = null;
    }
    postProcess.dispose();
    renderer.dispose();
    if (renderer.domElement && renderer.domElement.parentNode) {
      renderer.domElement.parentNode.removeChild(renderer.domElement);
    }
    delete window.__APEX_DH_DEBUG__;
  }
  function onPageHide(e) {
    if (e && e.persisted) return;
    dispose();
  }
  window.addEventListener('pagehide', onPageHide);

  // Helper: update light-view texel-snapped dynamic sun shadow box, sky dome & alpine panorama
  const _shadowWorldUp = new THREE.Vector3(0, 1, 0);
  const _sunRight = new THREE.Vector3();
  const _sunUp = new THREE.Vector3();
  const _shadowFocus = new THREE.Vector3();
  function updateEnvironment(dt, st) {
    backdrop?.update(dt, st);

    if (csmShadow) {
      const tx = Number(st?.x) || 0;
      const ty = (Number(st?.y) || 0) - 3;
      const tz = (Number(st?.z) || 0) + 10;
      sunLight.target.position.set(tx, ty, tz);
      sunLight.position.set(tx + sunOffset.x, ty + sunOffset.y, tz + sunOffset.z);
      sunLight.target.updateMatrixWorld();
      if (csmShadow.camera && Math.abs(camera.fov - _lastCsmFov) > 1.0) {
        _lastCsmFov = camera.fov;
        csmShadow.updateFrustums();
      }
      return;
    }

    _sunRight.crossVectors(_shadowWorldUp, activeSunDir);
    if (_sunRight.lengthSq() < 1e-6) {
      _sunRight.set(1, 0, 0);
    } else {
      _sunRight.normalize();
    }
    _sunUp.crossVectors(activeSunDir, _sunRight).normalize();

    _shadowFocus.set(st.x, st.y - 3, st.z + 10);
    const projRight = _shadowFocus.dot(_sunRight);
    const projUp = _shadowFocus.dot(_sunUp);
    const projDepth = _shadowFocus.dot(activeSunDir);
    const snapRight = Math.round(projRight / shadowTexelWorld) * shadowTexelWorld;
    const snapUp = Math.round(projUp / shadowTexelWorld) * shadowTexelWorld;

    const tx = _sunRight.x * snapRight + _sunUp.x * snapUp + activeSunDir.x * projDepth;
    const ty = _sunRight.y * snapRight + _sunUp.y * snapUp + activeSunDir.y * projDepth;
    const tz = _sunRight.z * snapRight + _sunUp.z * snapUp + activeSunDir.z * projDepth;
    sunLight.target.position.set(tx, ty, tz);
    sunLight.position.set(tx + sunOffset.x, ty + sunOffset.y, tz + sunOffset.z);
    sunLight.target.updateMatrixWorld();

    if (renderer.shadowMap.enabled) {
      const targetMoved =
        Number.isNaN(_lastShadowTargetX) ||
        Math.abs(tx - _lastShadowTargetX) > shadowTexelWorld * 0.25 ||
        Math.abs(ty - _lastShadowTargetY) > shadowTexelWorld * 0.25 ||
        Math.abs(tz - _lastShadowTargetZ) > shadowTexelWorld * 0.25;
      const sunMoved =
        Number.isNaN(_lastShadowSunX) ||
        Math.abs(activeSunDir.x - _lastShadowSunX) > 1e-4 ||
        Math.abs(activeSunDir.y - _lastShadowSunY) > 1e-4 ||
        Math.abs(activeSunDir.z - _lastShadowSunZ) > 1e-4;
      const modeChanged =
        gameState !== _lastShadowMode || cameraMode !== _lastShadowCameraMode;

      const speedKmh = Number(st?.speedKmh) || 0;
      const isActivelyRiding =
        gameState === 'playing' || (gameState === 'finished' && !finishedSettled);
      const bx = Number(st?.x) || 0;
      const by = Number(st?.y) || 0;
      const bz = Number(st?.z) || 0;
      const byaw = Number(st?.yaw) || 0;
      const bpitch = Number(st?.pitch) || 0;
      const broll = Number(st?.roll) || 0;
      const bikeMoved =
        isActivelyRiding && (
          speedKmh > 0.25 ||
          Boolean(ragdollSystem?.isActive?.()) ||
          Number.isNaN(_lastShadowBikeX) ||
          Math.abs(bx - _lastShadowBikeX) > shadowTexelWorld * 0.5 ||
          Math.abs(by - _lastShadowBikeY) > shadowTexelWorld * 0.5 ||
          Math.abs(bz - _lastShadowBikeZ) > shadowTexelWorld * 0.5 ||
          Math.abs(byaw - _lastShadowBikeYaw) > 0.01 ||
          Math.abs(bpitch - _lastShadowBikePitch) > 0.01 ||
          Math.abs(broll - _lastShadowBikeRoll) > 0.01
        );

      if (_shadowDirty || targetMoved || sunMoved || modeChanged || bikeMoved) {
        renderer.shadowMap.needsUpdate = true;
        _shadowDirty = false;
        _lastShadowTargetX = tx;
        _lastShadowTargetY = ty;
        _lastShadowTargetZ = tz;
        _lastShadowSunX = activeSunDir.x;
        _lastShadowSunY = activeSunDir.y;
        _lastShadowSunZ = activeSunDir.z;
        _lastShadowBikeX = bx;
        _lastShadowBikeY = by;
        _lastShadowBikeZ = bz;
        _lastShadowBikeYaw = byaw;
        _lastShadowBikePitch = bpitch;
        _lastShadowBikeRoll = broll;
        _lastShadowMode = gameState;
        _lastShadowCameraMode = cameraMode;
      }
    }
  }

  // Menu showcase camera helper (frames bike + rider in right two-thirds with alpine peaks behind)
  function updateMenuCamera(dt, st) {
    menuOrbitAngle += dt * 0.14;
    const sway = Math.sin(menuOrbitAngle) * 0.18;
    const camX = st.x - 1.55 + sway * 0.45;
    const camY = st.y + 1.18;
    const camZ = st.z - 2.35;
    if (Math.abs(camera.fov - 48) > 0.05) {
      camera.fov = 48;
      camera.updateProjectionMatrix();
    }
    camera.position.set(camX, camY, camZ);
    camera.lookAt(st.x + 0.55, st.y + 0.92, st.z + 1.4);
  }

  // Expose QA hook only in local development or explicit ?debug=1 mode
  const isDebugEnabled =
    location.protocol === 'file:' ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.search.includes('debug=1');

  if (isDebugEnabled) {
    window.__APEX_DH_DEBUG__ = {
      loadTrack: (id) => loadTrack(id),
      getTrackList: () => TRACK_CATALOG.map((t) => t.id),
      getActiveTrackId: () => activeTrackId,
      getTrackManifest: () => track?.manifest,
      getGameState: () => gameState,
      getCameraMode: () => cameraMode,
      getV48Vfx: () => ({ trailSkidMarks, visorSplatter, postProcess }),
      getV51Stats: () => ({
        csmActive: Boolean(csmShadow),
        csmCascades: csmShadow?.cascades || 0,
        grass: alpineGrass?.getStats?.() || null,
        postProcess: postProcess?.getSsaoStats?.() || null,
      }),
      getPhysicsState: () => lastPhysicsState,
      getTrackCenterAtZ: (z) => track.getTrackCenterAtZ(z),
      getTrackSurfaceAt: (x, z) => track.getSurfaceAt(x, z),
      getSceneryStats: () => scenery?.stats,
      getCourseTapeStats: () => courseTapeLayout?.stats,
      getTornTapeCount: () => courseTapeSystem.getTearCount?.() ?? 0,
      getActiveDetachedScrapCount: () => courseTapeSystem.getActiveDetachedScrapCount?.() ?? 0,
      getTornSpans: () => courseTapeSystem.getTornSpans?.() ?? [],
      getGhostPB: () => ghostSystem.getPB(),
      startTVReplay: () => enterTVReplay(),
      stopTVReplay: () => tvReplay?.stop?.(),
      getV49World: () => v49World,
      getTVReplay: () => tvReplay,
      getBikeDirtLevel: () => bikeDirtLevel,
      setBikeDirtLevel: (v) => { bikeDirtLevel = Math.max(0, Math.min(1, Number(v) || 0)); bikeRig.setDirtLevel?.(bikeDirtLevel); },
      isPostProcessEnabled: () => postProcess.isEnabled(),
      setPostProcessEnabled: (v) => postProcess.setEnabled(Boolean(v)),
      getLivingWorldStatus: () => ({
        livingWorldTime,
        terrainCloud: terrainMaterial?.userData?.getLivingWorldInfo?.() ?? null,
        foliageWind: scenery?.getLivingWorldInfo?.() ?? null,
        ssao: postProcess?.getSsaoStats?.() ?? null,
      }),
      setLivingWorldTime: (t) => {
        livingWorldTime = Number(t) || 0;
        syncLivingWorld(livingWorldTime, livingWorldWindStrength);
        return {
          livingWorldTime,
          terrainCloud: terrainMaterial?.userData?.getLivingWorldInfo?.() ?? null,
          foliageWind: scenery?.getLivingWorldInfo?.() ?? null,
          ssao: postProcess?.getSsaoStats?.() ?? null,
        };
      },
      setSsaoEnabled: (v) => {
        postProcess?.setSsaoEnabled?.(Boolean(v));
        return postProcess?.getSsaoStats?.() ?? null;
      },
      triggerBail: (reason) => physics.triggerBail?.(reason),
      getRagdollState: () => ragdollSystem.getCameraPose?.(),
      getAudioSampleStats: () => audioVfx?.getSampleBankStats?.() ?? null,
      playUiSfx: (kind = 'click') => { audioVfx?.playUiSfx?.(kind); return true; },
      triggerDemoSplit: (index = 1, deltaSec = -0.84, isAuthorPace = false) => {
        const cfg = getTrackConfig(activeTrackId);
        const totalSectors = Array.isArray(cfg?.checkpoints) && cfg.checkpoints.length > 0
          ? cfg.checkpoints.length
          : 5;
        const idx = Math.max(0, Math.min(totalSectors - 1, Math.round(Number(index) || 0)));
        const target = activePaceTarget || computeActivePaceTarget(activeTrackId);
        const refSplits = target?.targetSplits || getTargetSplitsForTrack(cfg, getMedalsForTrack(cfg).gold);
        const refSec = Number(refSplits[idx]) || 24.0;
        const dSec = Number.isFinite(Number(deltaSec)) ? Number(deltaSec) : -0.84;
        const splitTimeSec = Math.max(0.5, refSec + dSec);
        const sectorNames = Array.isArray(cfg?.sectorNames) ? cfg.sectorNames : DEFAULT_SECTOR_NAMES;
        const payload = {
          sectorIndex: idx,
          totalSectors,
          sectorName: sectorNames[idx] || '',
          deltaSec: dSec,
          splitTimeSec,
          refLabel: target?.refLabel || 'VS ЗОЛОТО',
          isAuthorPace: Boolean(isAuthorPace),
        };
        ui?.showSplitDelta?.(payload);
        audioVfx?.playUiSfx?.(dSec <= 0 ? 'splitAhead' : 'splitBehind');
        return payload;
      },
      triggerDemoFinish: (timeSec = null) => {
        const cfg = getTrackConfig(activeTrackId);
        const medals = getMedalsForTrack(cfg);
        const finalTime = Number.isFinite(Number(timeSec)) && Number(timeSec) > 0
          ? Number(timeSec)
          : Math.max(1, medals.author - 0.63);
        const medalTier = evalMedalForTime(finalTime, cfg);
        const nextTarget = getNextTargetForTime(finalTime, cfg);
        const splits = getTargetSplitsForTrack(cfg, finalTime, medalTier);
        const refSplits = getTargetSplitsForTrack(cfg, medals.gold, 'gold');
        const splitDeltas = splits.map((t, i) => Math.round((t - (refSplits[i] ?? t)) * 100) / 100);
        const payload = {
          ...lastPhysicsState,
          finishTimeSec: finalTime,
          topSpeedKmh: Math.max(72, lastPhysicsState?.topSpeedKmh || 78),
          totalAirtimeSec: Math.max(4.2, lastPhysicsState?.totalAirtimeSec || 4.8),
          flowScore: Math.max(1250, lastPhysicsState?.flowScore || 1480),
          hadCrash: false,
          isNewPB: true,
          medalTier,
          isNewMedal: true,
          medals,
          nextTarget,
          splits,
          splitDeltas,
          refLabel: 'VS ЗОЛОТО',
        };
        ui?.showFinishOverlay?.(payload);
        audioVfx?.playUiSfx?.('medalUnlock');
        return payload;
      },
      getMedalData: () => {
        const cfg = getTrackConfig(activeTrackId);
        return {
          trackId: activeTrackId,
          medals: getMedalsForTrack(cfg),
          activePaceTarget,
          records: getAllRecordsSafe(),
          runSplitTimes: runSplitTimes.slice(),
          runSplitDeltas: runSplitDeltas.slice(),
        };
      },
      preloadAudioSamples: async () => {
        if (audioVfx?.ensureAudio) audioVfx.ensureAudio();
        if (audioVfx?.unlockAudio) audioVfx.unlockAudio();
        else if (audioVfx?.unlock) audioVfx.unlock();
        const ctx = audioVfx?.ctx || audioVfx?._ctx || null;
        if (audioVfx?.sampleBank && ctx && typeof audioVfx.sampleBank.preload === 'function') {
          await audioVfx.sampleBank.preload(ctx);
        }
        return audioVfx?.getSampleBankStats?.() ?? null;
      },
      applySettings,
      startRun,
      toggleCamera,
      resetBikeToTrail,
      pauseGame,
      resumeGame,
      returnToMenu,
      dispose,
      setTouchVisible: (v) => ui.setTouchVisible(Boolean(v)),
      setPaused: (v) => { qaPaused = Boolean(v); },
      renderOnce: () => {
        if (gameState === 'menu') {
          applyMenuGroundedBikeTransform(lastPhysicsState);
          bikeRig.group.updateMatrixWorld(true);
          updateMenuCamera(0, lastPhysicsState);
          updateEnvironment(0.016, lastPhysicsState);
        }
        renderFrame(0.016);
      },
      triggerTestLanding: (intensity = 0.85, surface = 'dirt') => {
        impactVfx.triggerLanding(
          { x: lastPhysicsState.x, y: lastPhysicsState.y, z: lastPhysicsState.z },
          intensity,
          surface
        );
      },
      stepSyntheticInput: (dtSec, inputObj, shouldRender = true) => {
        const steps = Math.max(1, Math.round(dtSec / (1 / 60)));
        const stepDt = dtSec / steps;
        let ragdollState = null;
        for (let i = 0; i < steps; i++) {
          const simStepDt = bottomOutHitstopTimer > 0 ? stepDt * 0.55 : stepDt;
          lastPhysicsState = physics.update(simStepDt, inputObj);
          processV21ImpactTelemetry(stepDt, lastPhysicsState);
          maybeTriggerCrashEjection(lastPhysicsState);
          if (ragdollSystem.isActive()) {
            ragdollState = stepActiveRagdoll(stepDt);
          } else {
            applyBikeTransform(lastPhysicsState, 0);
            updateBikeRigFromState(stepDt, lastPhysicsState);
          }
          const gRes = ghostSystem.update(stepDt, lastPhysicsState);
          if (lastPhysicsState?.lastSplitEvent?.seq > lastHandledSplitSeq) {
            handlePhysicsSplitEvent(lastPhysicsState);
          } else if (gRes && gRes.splitEvent && typeof ui.showSplitDelta === 'function') {
            const cfg = getTrackConfig(activeTrackId);
            const totalSectors = Array.isArray(cfg?.checkpoints) ? cfg.checkpoints.length : 5;
            const sIdx = Math.max(0, Math.min(totalSectors - 1, Math.round(Number(gRes.splitEvent.sectorIndex ?? 0) || 0)));
            const dSec = Number(gRes.splitEvent.deltaSec);
            if (Number.isFinite(dSec)) {
              const splitTimeSec = Number.isFinite(gRes.splitEvent.timeSec) ? gRes.splitEvent.timeSec : lastPhysicsState.elapsedSec;
              if (sIdx >= 0 && sIdx < totalSectors && Number.isFinite(Number(splitTimeSec))) {
                runSplitTimes[sIdx] = Number(splitTimeSec);
                runSplitDeltas[sIdx] = dSec;
              }
              const sectorNames = Array.isArray(cfg?.sectorNames) ? cfg.sectorNames : DEFAULT_SECTOR_NAMES;
              ui.showSplitDelta({
                sectorIndex: sIdx,
                totalSectors,
                sectorName: sectorNames[sIdx] || '',
                deltaSec: dSec,
                splitTimeSec,
                refLabel: activePaceTarget?.refLabel || 'VS PB',
                isAuthorPace: false,
              });
              audioVfx?.playUiSfx?.(dSec <= 0 ? 'splitAhead' : 'splitBehind');
            }
          }
          audioVfx.update(stepDt, lastPhysicsState, bikeRig, camera, cameraMode, ragdollState);
          applyHardcoreCameraFeedback(stepDt, lastPhysicsState, cameraMode, ragdollSystem.isActive());
          dustVfx.update(stepDt, lastPhysicsState, bikeRig, camera);
          atmosphereVfx.update(stepDt, lastPhysicsState, bikeRig, camera, cameraMode);
          impactVfx.update(stepDt, lastPhysicsState, bikeRig.group);
          updateV48Vfx(stepDt, lastPhysicsState);
          courseTapeSystem.update(stepDt, lastPhysicsState);
          if (ragdollSystem.isActive() && lastPhysicsState.crashRestartReady) {
            restartFullRunFromCrash();
            ragdollState = null;
            break;
          }
        }
        if (!ragdollSystem.isActive()) {
          syncVisualStateFromPhysics(lastPhysicsState);
        }
        ui.updateHUD(lastPhysicsState, cameraMode);
        updateEnvironment(dtSec, lastPhysicsState);
        if (shouldRender) renderFrame(dtSec);
        return lastPhysicsState;
      },
    };
  }

  function maybeTriggerCrashEjection(st) {
    if (gameState !== 'playing' || !st?.crashed) return;
    const ev = st.crashEvent;
    if (!ev || !(ev.id > lastHandledCrashId)) return;

    lastHandledCrashId = ev.id;
    crashSlowMoTimer = 0.38;
    bikeRig.setRiderVisible?.(false);
    bikeRig.setFpvArmsVisible?.(false);

    const crashReason = ev.reason || st.crashReason || 'ПАДЕНИЕ!';
    ragdollSystem.eject({
      bikePos: bikeRig.group.position,
      bikeQuat: bikeRig.group.quaternion,
      velocity: { x: ev.preVx, y: ev.preVy, z: ev.preVz },
      impactNormal: { x: ev.normalX, z: ev.normalZ },
      impactSpeed: ev.impactSpeed,
      reason: crashReason,
      cameraMode,
    });
    ragdollSystem.setHeadVisible(cameraMode !== 'fpv');

    const burstIntensity = Math.min(1, Math.max(0.55, (Number(ev.impactSpeed) || 12) / 14));
    const burstSurface = st.surface || 'dirt';
    if (typeof impactVfx.triggerLandingBurst === 'function') {
      impactVfx.triggerLandingBurst(bikeRig.group.position, burstIntensity, burstSurface);
    } else {
      impactVfx.triggerLanding?.(bikeRig.group.position, burstIntensity, burstSurface);
    }
    postParams.impactPulse = Math.max(postParams.impactPulse, 0.95);
    ui.showCrashOverlay?.({
      reason: crashReason,
      flightDistanceM: 0,
      remainingSec: st.crashDuration || 3.2,
    });
  }

  function stepActiveRagdoll(dt) {
    let ragdollDt = dt;
    if (crashSlowMoTimer > 0) {
      crashSlowMoTimer = Math.max(0, crashSlowMoTimer - dt);
      ragdollDt = dt * (0.42 + 0.58 * (1 - crashSlowMoTimer / 0.38));
      audioVfx.setSlowMoFactor?.(crashSlowMoTimer / 0.38);
    } else {
      audioVfx.setSlowMoFactor?.(0);
    }
    const ragdollState = ragdollSystem.update(ragdollDt, bikeRig);
    if (ragdollState && Array.isArray(ragdollState.impactEvents)) {
      for (let i = 0; i < ragdollState.impactEvents.length; i++) {
        const evt = ragdollState.impactEvents[i];
        if (!evt) continue;
        if (evt.kind === 'body' || evt.type === 'body') {
          audioVfx.triggerBodyThud?.(evt.intensity);
        } else if (evt.kind === 'bike' || evt.type === 'bike') {
          audioVfx.triggerBikeClatter?.(evt.intensity);
        }
        if (evt.pos && typeof impactVfx.triggerLanding === 'function') {
          impactVfx.triggerLanding(
            evt.pos,
            Math.min(0.85, Math.max(0.2, (Number(evt.intensity) || 0.4) * 0.65)),
            lastPhysicsState.surface || 'dirt'
          );
        }
      }
    }
    ui.updateCrashOverlay?.({
      reason: ragdollState?.reason || lastPhysicsState.crashReason || 'ПАДЕНИЕ!',
      flightDistanceM: ragdollState?.flightDistanceM || 0,
      remainingSec: Math.max(0, (lastPhysicsState.crashDuration || 3.2) - (lastPhysicsState.crashElapsed || 0)),
    });
    return ragdollState;
  }

  // Main Animation Loop (Fixed-Timestep Physics + Visual Interpolation)
  let qaPaused = false;
  let lastTime = performance.now();
  let menuOrbitAngle = 0;
  let livingWorldTime = 0;
  const livingWorldWindStrength = 1.0;

  function syncLivingWorld(t, windStrength = livingWorldWindStrength) {
    terrainMaterial?.userData?.updateLivingWorld?.(t, windStrength);
    scenery?.updateLivingWorld?.(t, windStrength);
    backdrop?.updateLivingWorld?.(t, windStrength);
  }

  function animate(now) {
    if (disposed) return;
    rafId = requestAnimationFrame(animate);
    if (qaPaused || contextLost) return;

    if (photoMode?.isActive?.()) {
      const photoDt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;
      photoMode.update?.(photoDt);
      renderFrame(photoDt);
      return;
    }

    if (tvReplay?.isActive?.()) {
      const repDt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;
      tvReplay.update(repDt, (st) => {
        if (!st || !bikeRig?.group) return;
        bikeRig.group.position.set(st.x, st.y, st.z);
        bikeRig.group.rotation.order = 'YXZ';
        bikeRig.group.rotation.set(-(st.pitch || 0), (st.yaw || 0) + (st.whip || 0), -(st.roll || 0));
        bikeRig.setRiderVisible?.(true);
        bikeRig.setFpvArmsVisible?.(false);
        bikeRig.group.visible = true;
        const speedMs = Number(st.speedMs ?? st.speed) || 0;
        const isAir = (Number(st.airborne) || 0) > 0.25;
        bikeUpdateOpts.speedMs = speedMs;
        bikeUpdateOpts.wheelSpeedRad = isAir ? speedMs * 1.4 : speedMs / 0.37;
        bikeUpdateOpts.steerAngle = (Number(st.steer) || 0) * 0.55;
        bikeUpdateOpts.forkCompression = Number(st.fork) || 0.12;
        bikeUpdateOpts.rearCompression = Number(st.rear) || 0.12;
        bikeUpdateOpts.airborne = isAir;
        bikeUpdateOpts.leanAngle = Number(st.roll) || 0;
        bikeUpdateOpts.pedaling = !isAir && speedMs > 1.5;
        bikeRig.update?.(tvReplay.paused ? 0 : repDt, bikeUpdateOpts);
        bikeRig.group.updateMatrixWorld(true);
      });
      v49World?.update?.(repDt, null);
      alpineBirds?.update?.(repDt, camera.position, livingWorldTime);
      updateEnvironment(repDt, lastPhysicsState);
      renderFrame(repDt);
      return;
    }

    if (gameState === 'paused') {
      if (needsStaticRender) {
        renderFrame(0.016);
        needsStaticRender = false;
      }
      return;
    }

    if (gameState === 'finished' && finishedSettled) {
      if (needsStaticRender) {
        renderFrame(0.016);
        needsStaticRender = false;
      }
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
    lastTime = now;

    livingWorldTime += dt;
    syncLivingWorld(livingWorldTime, livingWorldWindStrength);

    if (gameState === 'playing') {
      const rawIn = ui.getInput() || {};
      const scaledSteer = -(Number(rawIn.steer) || 0); // steerSensitivity already applied in PinkTrailUI.getInput()
      physInput.steer = scaledSteer < -1 ? -1 : scaledSteer > 1 ? 1 : scaledSteer;
      physInput.pedal = Math.max(0, Math.min(1, Number(rawIn.pedal) || 0));
      physInput.brake = Math.max(0, Math.min(1, Number(rawIn.brake) || 0));
      physInput.brakeFront = Math.max(0, Math.min(1, Number(rawIn.brakeFront) || 0));
      physInput.brakeRear = Math.max(0, Math.min(1, Number(rawIn.brakeRear) || 0));
      physInput.pump = rawIn.pump ? 1 : 0;
      physInput.pumpHold = rawIn.pumpHold ? 1 : 0;
      physInput.drift = rawIn.drift ? 1 : 0;
      physInput.manual = Boolean(rawIn.manual);

      const simDt = bottomOutHitstopTimer > 0 ? dt * 0.55 : dt;
      simAccumulator += simDt;
      let substeps = 0;
      while (simAccumulator >= FIXED_DT && substeps < MAX_SUBSTEPS) {
        copyVisualPose(prevVisualState, currVisualState);
        lastPhysicsState = physics.update(FIXED_DT, physInput);
        copyVisualPose(currVisualState, lastPhysicsState);
        const gRes = ghostSystem.update(FIXED_DT, lastPhysicsState);
        if (lastPhysicsState?.lastSplitEvent?.seq > lastHandledSplitSeq) {
          handlePhysicsSplitEvent(lastPhysicsState);
        } else if (gRes && gRes.splitEvent && typeof ui.showSplitDelta === 'function') {
          const cfg = getTrackConfig(activeTrackId);
          const totalSectors = Array.isArray(cfg?.checkpoints) ? cfg.checkpoints.length : 5;
          const sIdx = Math.max(0, Math.min(totalSectors - 1, Math.round(Number(gRes.splitEvent.sectorIndex ?? 0) || 0)));
          const dSec = Number(gRes.splitEvent.deltaSec);
          if (Number.isFinite(dSec)) {
            const splitTimeSec = Number.isFinite(gRes.splitEvent.timeSec) ? gRes.splitEvent.timeSec : lastPhysicsState.elapsedSec;
            if (sIdx >= 0 && sIdx < totalSectors && Number.isFinite(Number(splitTimeSec))) {
              runSplitTimes[sIdx] = Number(splitTimeSec);
              runSplitDeltas[sIdx] = dSec;
            }
            const sectorNames = Array.isArray(cfg?.sectorNames) ? cfg.sectorNames : DEFAULT_SECTOR_NAMES;
            ui.showSplitDelta({
              sectorIndex: sIdx,
              totalSectors,
              sectorName: sectorNames[sIdx] || '',
              deltaSec: dSec,
              splitTimeSec,
              refLabel: activePaceTarget?.refLabel || 'VS PB',
              isAuthorPace: false,
            });
            audioVfx?.playUiSfx?.(dSec <= 0 ? 'splitAhead' : 'splitBehind');
          }
        }
        simAccumulator -= FIXED_DT;
        substeps++;
      }
      if (substeps === MAX_SUBSTEPS && simAccumulator > FIXED_DT) {
        simAccumulator = 0;
      }

      processV21ImpactTelemetry(dt, lastPhysicsState);
      maybeTriggerCrashEjection(lastPhysicsState);

      let ragdollState = null;
      if (ragdollSystem.isActive()) {
        ragdollState = stepActiveRagdoll(dt);
      } else {
        const alpha = simAccumulator / FIXED_DT;
        interpolateVisualPose(interpVisualState, prevVisualState, currVisualState, alpha);
        applyBikeTransform(interpVisualState, 0);
        updateBikeRigFromState(dt, lastPhysicsState);
      }

      audioVfx.update(dt, lastPhysicsState, bikeRig, camera, cameraMode, ragdollState);
      applyHardcoreCameraFeedback(dt, lastPhysicsState, cameraMode, ragdollSystem.isActive());
      dustVfx.update(dt, lastPhysicsState, bikeRig, camera);
      atmosphereVfx.update(dt, lastPhysicsState, bikeRig, camera, cameraMode);
      impactVfx.update(dt, lastPhysicsState, bikeRig.group);
      updateV48Vfx(dt, lastPhysicsState);
      courseTapeSystem.update(dt, lastPhysicsState);
      ui.updateHUD(lastPhysicsState, cameraMode);

      if (ragdollSystem.isActive() && lastPhysicsState.crashRestartReady) {
        restartFullRunFromCrash();
      } else if (lastPhysicsState.finished) {
        gameState = 'finished';
        finishedSettled = false;
        syncRiderVisibility();

        const cfg = getTrackConfig(activeTrackId);
        const medals = getMedalsForTrack(cfg);
        const finalTime = Number(lastPhysicsState.finishTimeSec ?? lastPhysicsState.elapsedSec ?? 0);
        const prevRecords = getAllRecordsSafe();
        const prevBestMedal = prevRecords[activeTrackId]?.bestMedal || 'none';
        const medalTier = evalMedalForTime(finalTime, cfg);
        const isNewMedal = getMedalRankSafe(medalTier) > getMedalRankSafe(prevBestMedal);
        const nextTarget = getNextTargetForTime(finalTime, cfg);

        const pbInfo = ghostSystem.finishRun(finalTime, lastPhysicsState);
        const sectorSplits = Array.isArray(pbInfo?.sectorSplits) ? pbInfo.sectorSplits : [];
        const splits = runSplitTimes.length > 0
          ? runSplitTimes.slice()
          : sectorSplits.map((row) => row?.timeSec ?? null);
        const splitDeltas = runSplitDeltas.length > 0
          ? runSplitDeltas.slice()
          : sectorSplits.map((row) => row?.deltaSec ?? null);

        if (typeof ghostSystem.recordRunResult === 'function') {
          try {
            ghostSystem.recordRunResult({
              trackId: activeTrackId,
              timeSec: finalTime,
              medalTier,
              splits,
            });
          } catch {}
        }

        const finishPayload = {
          ...lastPhysicsState,
          isNewPB: pbInfo.isNewPB,
          pbSec: pbInfo.pbTimeSec,
          prevPbSec: pbInfo.prevPbTimeSec,
          sectorSplits,
          ghostLabel: pbInfo.ghostLabel,
          isReferenceGhost: pbInfo.isReferenceGhost,
          medalTier,
          isNewMedal,
          medals,
          nextTarget,
          splits,
          splitDeltas,
          refLabel: activePaceTarget?.refLabel || pbInfo.ghostLabel || 'VS PB',
          analytics: physics?.getRunAnalytics?.() || null,
        };
        if (typeof ui.showFinishOverlay === 'function') {
          ui.showFinishOverlay(finishPayload);
        } else {
          ui.showFinishScreen(finishPayload);
        }
        refreshTrackRecordsAndPace();
        if (isNewMedal) {
          audioVfx?.playUiSfx?.('medalUnlock');
        }
      }
    } else if (gameState === 'menu') {
      const st = lastPhysicsState;
      applyMenuGroundedBikeTransform(st);
      bikeUpdateOpts.speedKmh = 0;
      bikeUpdateOpts.steerAngle = Math.sin(menuOrbitAngle * 1.4) * 0.06;
      bikeUpdateOpts.forkCompress01 = 0.06;
      bikeUpdateOpts.rearCompress01 = 0.06;
      bikeUpdateOpts.frontSuspComp = 0.06;
      bikeUpdateOpts.rearSuspComp = 0.06;
      bikeUpdateOpts.bottomOutIntensity = 0;
      bikeUpdateOpts.impactG = 0;
      bikeUpdateOpts.barTwitch = 0;
      bikeUpdateOpts.counterSteerBar = 0;
      bikeUpdateOpts.brakeDive = 0;
      bikeUpdateOpts.rearSlipAngle = 0;
      bikeUpdateOpts.tireLoadFront = 0.5;
      bikeUpdateOpts.tireLoadRear = 0.5;
      bikeUpdateOpts.counterPumpSuccess = false;
      bikeUpdateOpts.whipSnapIntensity = 0;
      bikeUpdateOpts.wobbleAmp = 0;
      bikeUpdateOpts.wobblePhase = 0;
      bikeUpdateOpts.casingIntensity = 0;
      bikeUpdateOpts.wetRootSlip = 0;
      bikeUpdateOpts.brakeL = 0;
      bikeUpdateOpts.brakeR = 0;
      bikeUpdateOpts.gradePct = -14;
      bikeUpdateOpts.gear = 5;
      bikeUpdateOpts.pedaling = false;
      bikeUpdateOpts.airWhipAngle = 0;
      bikeUpdateOpts.airRoll = 0;
      bikeUpdateOpts.scrubIntensity = 0;
      bikeUpdateOpts.scrubActive = false;
      bikeUpdateOpts.pitchError = 0;
      bikeUpdateOpts.airborne = false;
      bikeUpdateOpts.airTime = 0;
      bikeRig.update(dt, bikeUpdateOpts);
      bikeRig.group.updateMatrixWorld(true);
      updateMenuCamera(dt, st);
      atmosphereVfx.update(dt, st, bikeRig, camera, 'chase');
      courseTapeSystem.update(dt, st);
    } else if (gameState === 'finished') {
      simAccumulator += dt;
      let substeps = 0;
      while (simAccumulator >= FIXED_DT && substeps < MAX_SUBSTEPS) {
        copyVisualPose(prevVisualState, currVisualState);
        lastPhysicsState = physics.update(FIXED_DT, finishCoastInput);
        copyVisualPose(currVisualState, lastPhysicsState);
        ghostSystem.update(FIXED_DT, lastPhysicsState);
        simAccumulator -= FIXED_DT;
        substeps++;
      }
      if (substeps === MAX_SUBSTEPS && simAccumulator > FIXED_DT) {
        simAccumulator = 0;
      }
      const alpha = simAccumulator / FIXED_DT;
      interpolateVisualPose(interpVisualState, prevVisualState, currVisualState, alpha);
      applyBikeTransform(interpVisualState, 0);
      updateBikeRigFromState(dt, lastPhysicsState, false);
      audioVfx.update(dt, lastPhysicsState, bikeRig, camera, 'chase');
      applyHardcoreCameraFeedback(dt, lastPhysicsState, 'chase', false);
      dustVfx.update(dt, lastPhysicsState, bikeRig, camera);
      atmosphereVfx.update(dt, lastPhysicsState, bikeRig, camera, 'chase');
      impactVfx.update(dt, lastPhysicsState, bikeRig.group);
      updateV48Vfx(dt, lastPhysicsState);
      courseTapeSystem.update(dt, lastPhysicsState);
      if (lastPhysicsState.speedKmh < 1.2 && lastPhysicsState.isGrounded) {
        finishedSettled = true;
        suspendAudioSafe();
      }
    }

    if (v49World) {
      const v49Res = v49World.update(dt, lastPhysicsState);
      if (v49Res && audioVfx) {
        if (v49Res.branchSnapped) audioVfx.playBranchSnap?.(0.85);
        if (v49Res.rockKicked) audioVfx.playRockClatter?.(0.72);
        if (v49Res.creakIntensity > 0.05) audioVfx.updateBridgeCreak?.(v49Res.creakIntensity, dt);
      }
    }
        alpineBirds?.update?.(dt, camera.position, livingWorldTime);
    alpineGrass?.update?.(dt, lastPhysicsState, bikeRig, livingWorldTime, livingWorldWindStrength);
    alpineScree?.update?.(dt, lastPhysicsState, bikeRig);
    updateEnvironment(dt, lastPhysicsState);
    renderFrame(dt);

    if (showFpsEnabled) {
      fpsAccumTime += dt;
      fpsFrameCount++;
      if (fpsAccumTime >= 0.4) {
        const fps = Math.round(fpsFrameCount / fpsAccumTime);
        ui.setFps?.(fps);
        fpsAccumTime = 0;
        fpsFrameCount = 0;
      }
    }
  }

  // Final shader compile & first menu frame before dismissing loader
  loader?.setProgress(96, 'Компиляция шейдеров и первый кадр...');
  await yieldFrame();
  applyMenuGroundedBikeTransform(lastPhysicsState);
  bikeRig.group.updateMatrixWorld(true);
  updateMenuCamera(0, lastPhysicsState);
  alpineGrass?.update?.(0.016, lastPhysicsState, bikeRig, 0, livingWorldWindStrength);
  alpineScree?.update?.(0.016, lastPhysicsState, bikeRig);
  updateEnvironment(0.016, lastPhysicsState);
  if (!isNodeRenderer && typeof renderer.compile === 'function') {
    try { renderer.compile(scene, camera); } catch {}
  }
  renderFrame(0.016);

  loader?.setProgress(100, 'Готово!');
  window.__APEX_DH_BOOTED__ = true;
  loader?.hide();
  lastTime = performance.now();
  rafId = requestAnimationFrame(animate);
}

const bootSafe = () => {
  initGame().catch((err) => {
    console.error('[APEX DH-29] Boot error:', err);
    try { window.__APEX_DH_LOADER__?.hide?.(); } catch {}
    const container = document.getElementById('game-canvas-wrap') || document.body;
    showFatalError(
      container,
      'Ошибка загрузки игры: ' + (err?.message || String(err)) + '. Попробуйте обновить страницу.'
    );
  });
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootSafe, { once: true });
} else {
  bootSafe();
}
