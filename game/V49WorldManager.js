/**
 * V49WorldManager.js
 * Unified v49 World Orchestrator (Pure ES module, zero bare 'three' imports).
 *
 * Mounts all approved Stage-1 & Stage-2 v49 modules onto the live APEX DH-29
 * downhill track with accurate centerline/tangent alignment, distance-culled
 * physics updates, WebAudio foley event flags, quality scaling, leak-free
 * reset(), and full GPU disposal.
 *
 * Modules orchestrated:
 *   - ./v49/AlpineCreekModels.js
 *   - ./v49/AlpineStreamWaterVFX.js
 *   - ./v49/AlpineNatureLifeVFX.js
 *   - ./v49/AlpineCloudShadowsVFX.js
 *   - ./v49/TrailInteractiveRocks.js
 *   - ./v49/TrailSnappingBranches.js
 *   - ./v49/TrailFlexingPlanks.js
 * (Each module internally pulls its approved companion texture modules.)
 */

import { createAlpineStreamWater } from './v49/AlpineStreamWaterVFX.js';
import { createAlpineCreekEnvironment } from './v49/AlpineCreekModels.js';
import { createAlpineNatureLife } from './v49/AlpineNatureLifeVFX.js';
import { createAlpineCloudShadowsVFX } from './v49/AlpineCloudShadowsVFX.js';
import { createTrailInteractiveRocks } from './v49/TrailInteractiveRocks.js';
import { createTrailSnappingBranches } from './v49/TrailSnappingBranches.js';
import { createTrailFlexingPlanks } from './v49/TrailFlexingPlanks.js';

const VALID_QUALITIES = new Set(['low', 'medium', 'high', 'ultra']);
const PHYSICS_CULL_DIST = 45.0;
const PHYSICS_CULL_DIST_SQ = PHYSICS_CULL_DIST * PHYSICS_CULL_DIST;
const CREEK_CULL_DIST = 110.0;
const CREEK_CULL_DIST_SQ = CREEK_CULL_DIST * CREEK_CULL_DIST;
const DEFAULT_SUN_DIR = { x: 0.58, y: 0.28, z: 0.76 };

function normalizeQuality(q) {
  return typeof q === 'string' && VALID_QUALITIES.has(q) ? q : 'high';
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function finiteOr(v, fallback = 0) {
  return Number.isFinite(v) ? v : fallback;
}

function resolveSunDir(sunDir) {
  if (!sunDir) return { ...DEFAULT_SUN_DIR };
  if (Array.isArray(sunDir)) {
    return {
      x: finiteOr(sunDir[0], DEFAULT_SUN_DIR.x),
      y: finiteOr(sunDir[1], DEFAULT_SUN_DIR.y),
      z: finiteOr(sunDir[2], DEFAULT_SUN_DIR.z),
    };
  }
  return {
    x: finiteOr(sunDir.x, DEFAULT_SUN_DIR.x),
    y: finiteOr(sunDir.y, DEFAULT_SUN_DIR.y),
    z: finiteOr(sunDir.z, DEFAULT_SUN_DIR.z),
  };
}

function extractWorldPos(bikeState) {
  if (!bikeState) return null;
  if (bikeState.position) {
    return {
      x: finiteOr(bikeState.position.x, 0),
      y: finiteOr(bikeState.position.y, 0),
      z: finiteOr(bikeState.position.z, 0),
    };
  }
  if (bikeState.pos) {
    return {
      x: finiteOr(bikeState.pos.x, 0),
      y: finiteOr(bikeState.pos.y, 0),
      z: finiteOr(bikeState.pos.z, 0),
    };
  }
  if (bikeState.x !== undefined || bikeState.z !== undefined) {
    return {
      x: finiteOr(bikeState.x, 0),
      y: finiteOr(bikeState.y, 0),
      z: finiteOr(bikeState.z, 0),
    };
  }
  return null;
}

function extractWorldVel(bikeState) {
  if (!bikeState) return { vx: 0, vy: 0, vz: 0, speed: 0 };
  const vx = bikeState.velocity
    ? finiteOr(bikeState.velocity.x, 0)
    : finiteOr(bikeState.vx, 0);
  const vy = bikeState.velocity
    ? finiteOr(bikeState.velocity.y, 0)
    : finiteOr(bikeState.vy, 0);
  const vz = bikeState.velocity
    ? finiteOr(bikeState.velocity.z, 0)
    : finiteOr(bikeState.vz, 0);
  const speed = typeof bikeState.speed === 'number' && Number.isFinite(bikeState.speed)
    ? bikeState.speed
    : (typeof bikeState.speedMs === 'number' && Number.isFinite(bikeState.speedMs)
      ? bikeState.speedMs
      : Math.hypot(vx, vz));
  return { vx, vy, vz, speed };
}

function distSqXZ(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

/**
 * Transform a world-space point into a zone's local space given its origin and Y yaw.
 * Zone forward (+Z) points along (sin(yaw), 0, cos(yaw)) to match DownhillTerrainTrack.
 */
function worldToZoneLocalXZ(wx, wz, originX, originZ, cosY, sinY) {
  const dx = wx - originX;
  const dz = wz - originZ;
  return {
    lx: dx * cosY - dz * sinY,
    lz: dx * sinY + dz * cosY,
  };
}

function zoneLocalToWorldXZ(lx, lz, originX, originZ, cosY, sinY) {
  return {
    wx: originX + lx * cosY + lz * sinY,
    wz: originZ - lx * sinY + lz * cosY,
  };
}

function makeLocalGetHeight(getWorldHeight, originX, originY, originZ, cosY, sinY) {
  if (typeof getWorldHeight !== 'function') return () => 0;
  return (lx, lz) => {
    const { wx, wz } = zoneLocalToWorldXZ(lx, lz, originX, originZ, cosY, sinY);
    return getWorldHeight(wx, wz) - originY;
  };
}

function buildLocalBikeState(bikeState, worldPos, worldVel, zone, useSlope = false) {
  const { lx, lz } = worldToZoneLocalXZ(
    worldPos.x,
    worldPos.z,
    zone.originX,
    zone.originZ,
    zone.cosY,
    zone.sinY
  );
  const baseLocalY = worldPos.y - zone.originY;
  const ly = useSlope ? baseLocalY - zone.slope * lz : baseLocalY;

  const lv = worldToZoneLocalXZ(
    worldVel.vx,
    worldVel.vz,
    0,
    0,
    zone.cosY,
    zone.sinY
  );

  const worldYaw = bikeState.yaw !== undefined
    ? bikeState.yaw
    : (bikeState.heading !== undefined ? bikeState.heading : (bikeState.rotationY || 0));

  return {
    x: lx,
    y: ly,
    z: lz,
    vx: lv.lx,
    vy: worldVel.vy,
    vz: lv.lz,
    speed: worldVel.speed,
    yaw: worldYaw - zone.yaw,
    airborne: bikeState.airborne !== undefined
      ? Boolean(bikeState.airborne)
      : (bikeState.isGrounded !== undefined ? !bikeState.isGrounded : false),
  };
}

function snapshotRocks(rocks) {
  if (!Array.isArray(rocks)) return [];
  return rocks.map((r) => ({
    ref: r,
    px: r.pos.x,
    py: r.pos.y,
    pz: r.pos.z,
    rx: r.rot ? r.rot.x : 0,
    ry: r.rot ? r.rot.y : 0,
    rz: r.rot ? r.rot.z : 0,
    groundY: r.groundY || 0,
  }));
}

function restoreRocks(snapshots) {
  for (let i = 0; i < snapshots.length; i++) {
    const s = snapshots[i];
    const r = s.ref;
    r.pos.set(s.px, s.py, s.pz);
    r.vel.set(0, 0, 0);
    if (r.angVel) r.angVel.set(0, 0, 0);
    if (r.rot) r.rot.set(s.rx, s.ry, s.rz);
    r.groundY = s.groundY;
    r.sleeping = true;
    r.kicked = false;
    r.bounceCount = 0;
    r.sleepTimer = 0;
    if (r.mesh) {
      r.mesh.position.set(s.px, s.py, s.pz);
      r.mesh.rotation.set(s.rx, s.ry, s.rz);
    }
  }
}

function snapshotBranches(branches) {
  if (!Array.isArray(branches)) return [];
  return branches.map((b) => ({
    ref: b,
    basePos: b.basePosition ? b.basePosition.clone() : null,
    baseYaw: b.baseYaw || 0,
    leftRest: b.leftRestPos ? b.leftRestPos.clone() : null,
    rightRest: b.rightRestPos ? b.rightRestPos.clone() : null,
  }));
}

function restoreBranches(snapshots) {
  for (let i = 0; i < snapshots.length; i++) {
    const s = snapshots[i];
    const b = s.ref;
    b.snapped = false;
    if (b.group && s.basePos) {
      b.group.position.copy(s.basePos);
      b.group.rotation.set(0, s.baseYaw, 0);
    }
    if (b.leftHalf && s.leftRest) {
      b.leftHalf.position.copy(s.leftRest);
      b.leftHalf.rotation.set(0, 0, 0);
    }
    if (b.rightHalf && s.rightRest) {
      b.rightHalf.position.copy(s.rightRest);
      b.rightHalf.rotation.set(0, 0, 0);
    }
    if (b.leftPhys) {
      if (s.leftRest) b.leftPhys.pos.copy(s.leftRest);
      b.leftPhys.vel.set(0, 0, 0);
      b.leftPhys.angVel.set(0, 0, 0);
      b.leftPhys.rot.set(0, 0, 0);
      b.leftPhys.settled = false;
      b.leftPhys.bounces = 0;
    }
    if (b.rightPhys) {
      if (s.rightRest) b.rightPhys.pos.copy(s.rightRest);
      b.rightPhys.vel.set(0, 0, 0);
      b.rightPhys.angVel.set(0, 0, 0);
      b.rightPhys.rot.set(0, 0, 0);
      b.rightPhys.settled = false;
      b.rightPhys.bounces = 0;
    }
  }
}

export class V49WorldManager {
  /**
   * @param {object} THREE - Three.js namespace
   * @param {THREE.Scene} scene - Active Three.js scene
   * @param {object} track - Track instance from createDownhillTrack(...)
   * @param {{ quality?: 'low'|'medium'|'high'|'ultra', sunDir?: object|number[] }} [options]
   */
  constructor(THREE, scene, track, options = {}) {
    this.THREE = THREE;
    this.scene = scene || null;
    this.track = track || null;
    this.quality = normalizeQuality(options.quality);
    this.sunDir = resolveSunDir(options.sunDir);
    this.disposed = false;

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'V49WorldManagerRoot';
    if (this.scene && typeof this.scene.add === 'function') {
      this.scene.add(this.rootGroup);
    }

    // Sub-module registries
    this.creek = null;
    this.cloudShadows = null;
    this.rockZones = [];
    this.branchZones = [];
    this.bridgeZone = null;

    // Resolve track query helpers cleanly (supports both legacy & current API names)
    this._sampleCenterline = this._resolveCenterlineFn(track);
    this._getWorldHeight = this._resolveHeightFn(track);

    const manifest = track?.manifest || {};
    const startZ = finiteOr(manifest.startZ ?? track?.startZ, 0);
    const finishZ = finiteOr(manifest.finishZ ?? track?.finishZ, 1200);

    // 1. Living Alpine Creek & Waterfall under North-Shore Bridge
    this._mountCreekUnderBridge(manifest.bridgeZone);

    // 2. Drifting Cloud Shadows & Volumetric Golden-Hour Sunbeams
    this._mountCloudShadows(startZ, finishZ, manifest.bridgeZone);

    // 3. Interactive Rock-Garden Stones
    this._mountRockGardens(manifest.rockGardenZones, startZ, finishZ);

    // 4. Snapping Dry Pine Branches
    this._mountBranchClusters(startZ, finishZ, manifest);

    // 5. Flexing Wooden North-Shore Bridge Planks
    this._mountBridgePlanks(manifest.bridgeZone);
  }

  _resolveCenterlineFn(track) {
    if (!track) return () => ({ cx: 0, cz: 0, yaw: 0, slope: 0, halfWidth: 3.0 });
    const fn = track.sampleCenterline || track.getTrackCenterAtZ || track.getCenterAtZ;
    if (typeof fn === 'function') {
      return (z) => {
        const res = fn.call(track, z) || {};
        return {
          cx: finiteOr(res.cx ?? res.x, 0),
          cz: finiteOr(res.cz ?? res.z, z),
          yaw: finiteOr(res.yaw, 0),
          slope: finiteOr(res.slope ?? res.deckSlope, 0),
          halfWidth: finiteOr(res.halfWidth, 3.0),
        };
      };
    }
    return (z) => ({ cx: 0, cz: z, yaw: 0, slope: 0, halfWidth: 3.0 });
  }

  _resolveHeightFn(track) {
    if (!track) return () => 0;
    const fn = track.getHeightAt || track.getGroundHeight || track.getTerrainHeight;
    if (typeof fn === 'function') {
      return (x, z) => finiteOr(fn.call(track, x, z), 0);
    }
    return () => 0;
  }

  _mountCreekUnderBridge(bz) {
    if (!bz || !Number.isFinite(bz.zCenter ?? bz.creekZ)) return;
    const THREE = this.THREE;
    const zCenter = finiteOr(bz.zCenter, bz.creekZ);
    const center = this._sampleCenterline(zCenter);
    const creekX = finiteOr(bz.creekX, center.cx);
    const creekZ = finiteOr(bz.creekZ, zCenter);
    const creekY = finiteOr(bz.creekY, this._getWorldHeight(creekX, creekZ) - 1.08);
    const creekYaw = center.yaw + Math.PI / 2;

    const creekRoot = new THREE.Group();
    creekRoot.name = 'V49AlpineCreekRoot';
    creekRoot.position.set(creekX, creekY, creekZ);
    creekRoot.rotation.set(0, creekYaw, 0);

    const creekEnv = createAlpineCreekEnvironment(THREE, {
      textureSize: 256,
      cobbleCount: 96,
      fernCount: 14,
      sedgeCount: 22,
      wildflowerCount: 18,
      castShadow: false,
      receiveShadow: true,
      quality: this.quality,
    });
    creekRoot.add(creekEnv.group);

    const streamWater = createAlpineStreamWater(THREE, {
      length: 16,
      width: 4.1,
      cascadeHeight: 1.02,
      boulders: creekEnv.boulderCoords,
      sunDir: this.sunDir,
      quality: this.quality,
    });
    streamWater.group.position.set(0, 0.04, 0.55);
    creekRoot.add(streamWater.group);

    const natureLife = createAlpineNatureLife(THREE, {
      waterfallPos: { x: 0, y: 0.52, z: -2.25 },
      streamLength: 16,
      quality: this.quality,
    });
    creekRoot.add(natureLife.group);

    this.rootGroup.add(creekRoot);
    this.creek = {
      root: creekRoot,
      env: creekEnv,
      water: streamWater,
      life: natureLife,
      originX: creekX,
      originZ: creekZ,
    };
  }

  _mountCloudShadows(startZ, finishZ, bridgeZone) {
    const anchorZ = Number.isFinite(bridgeZone?.zCenter)
      ? bridgeZone.zCenter
      : startZ + (finishZ - startZ) * 0.32;
    const midCenter = this._sampleCenterline(anchorZ);
    const useOverlay = false;

    const cloudShadows = createAlpineCloudShadowsVFX(this.THREE, {
      quality: this.quality,
      sunDir: this.sunDir,
      areaSize: this.quality === 'low' ? 60 : 120,
      center: { x: midCenter.cx, z: anchorZ },
      getHeight: (x, z) => this._getWorldHeight(x, z),
      includeOverlay: useOverlay,
    });

    this.rootGroup.add(cloudShadows.group);
    this.cloudShadows = cloudShadows;
  }

  _mountRockGardens(rawZones, startZ, finishZ) {
    const zones = Array.isArray(rawZones) && rawZones.length > 0
      ? rawZones.slice(0, 4)
      : [
          { zCenter: clamp(120, startZ + 40, finishZ - 80), halfLen: 10 },
          { zCenter: clamp(420, startZ + 40, finishZ - 80), halfLen: 10 },
        ];

    for (let i = 0; i < zones.length; i++) {
      const rg = zones[i];
      if (!rg || !Number.isFinite(rg.zCenter)) continue;
      const zCenter = rg.zCenter;
      const center = this._sampleCenterline(zCenter);
      const originX = center.cx;
      const originZ = zCenter;
      const originY = this._getWorldHeight(originX, originZ);
      const cosY = Math.cos(center.yaw);
      const sinY = Math.sin(center.yaw);
      const localGetHeight = makeLocalGetHeight(
        this._getWorldHeight,
        originX,
        originY,
        originZ,
        cosY,
        sinY
      );
      const areaLength = Math.max(10, finiteOr(rg.halfLen, 7) * 2);

      const mod = createTrailInteractiveRocks(this.THREE, {
        seed: 49017 + i * 131,
        areaLength,
        trailWidth: Math.max(3.0, center.halfWidth * 1.15),
        textureSize: 256,
        quality: this.quality,
      });
      mod.group.position.set(originX, originY, originZ);
      mod.group.rotation.set(0, center.yaw, 0);

      // Run one zero-dt tick to seat rocks onto local terrain height before snapshotting
      mod.update(0, null, localGetHeight);

      this.rootGroup.add(mod.group);
      this.rockZones.push({
        module: mod,
        originX,
        originY,
        originZ,
        yaw: center.yaw,
        cosY,
        sinY,
        slope: 0,
        localGetHeight,
        rockSnapshots: snapshotRocks(mod.rocks),
        kickedCount: 0,
      });
    }
  }

  _mountBranchClusters(startZ, finishZ, manifest = {}) {
    const lo = startZ + 40;
    const hi = Math.max(lo, finishZ - 80);
    const avoid = [];
    if (manifest.bridgeZone && Number.isFinite(manifest.bridgeZone.zCenter)) {
      avoid.push([manifest.bridgeZone.zCenter - 18, manifest.bridgeZone.zCenter + 18]);
    }
    if (manifest.dropZone && Number.isFinite(manifest.dropZone.zCenter)) {
      avoid.push([manifest.dropZone.zCenter - 18, manifest.dropZone.zCenter + 18]);
    }
    for (const rg of (manifest.rockGardenZones || [])) {
      if (Number.isFinite(rg?.zCenter)) {
        const hl = finiteOr(rg.halfLen, 10) + 12;
        avoid.push([rg.zCenter - hl, rg.zCenter + hl]);
      }
    }
    for (const wr of (manifest.wetRootZones || [])) {
      if (Number.isFinite(wr?.zMin) && Number.isFinite(wr?.zMax)) {
        avoid.push([wr.zMin - 10, wr.zMax + 10]);
      }
    }
    const isClear = (z) => !avoid.some(([a, b]) => z >= a && z <= b);
    const rawTargets = [85, 280];
    const usedZ = [];

    for (let i = 0; i < rawTargets.length; i++) {
      let zCenter = clamp(rawTargets[i], lo, hi);
      if (!isClear(zCenter)) {
        for (let shift = 16; shift <= 80; shift += 16) {
          if (zCenter + shift <= hi && isClear(zCenter + shift)) { zCenter += shift; break; }
          if (zCenter - shift >= lo && isClear(zCenter - shift)) { zCenter -= shift; break; }
        }
      }
      if (usedZ.some((z) => Math.abs(z - zCenter) < 25)) continue;
      usedZ.push(zCenter);

      const center = this._sampleCenterline(zCenter);
      const originX = center.cx;
      const originZ = zCenter;
      const originY = this._getWorldHeight(originX, originZ);
      const cosY = Math.cos(center.yaw);
      const sinY = Math.sin(center.yaw);
      const localGetHeight = makeLocalGetHeight(
        this._getWorldHeight,
        originX,
        originY,
        originZ,
        cosY,
        sinY
      );

      const mod = createTrailSnappingBranches(this.THREE, {
        seed: 49107 + i * 211,
        areaLength: 14,
        trailWidth: Math.max(2.8, center.halfWidth * 1.1),
        textureSize: 256,
        quality: this.quality,
        getHeight: localGetHeight,
      });
      mod.group.position.set(originX, originY, originZ);
      mod.group.rotation.set(0, center.yaw, 0);

      this.rootGroup.add(mod.group);
      this.branchZones.push({
        module: mod,
        originX,
        originY,
        originZ,
        yaw: center.yaw,
        cosY,
        sinY,
        slope: 0,
        localGetHeight,
        branchSnapshots: snapshotBranches(mod.branches),
        snappedCount: 0,
      });
    }
  }

  _mountBridgePlanks(bz) {
    if (!bz || !Number.isFinite(bz.zCenter)) return;
    const zCenter = bz.zCenter;
    const center = this._sampleCenterline(zCenter);
    const originX = finiteOr(bz.creekX, center.cx);
    const originZ = zCenter;
    const yaw = finiteOr(bz.yaw, center.yaw);
    const bridgeHalfLen = finiteOr(bz.halfLen, 4.5);
    const bridgeHalfWidth = finiteOr(bz.halfWidth, 1.45);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    let slope = bz.deckSlope;
    let originY = bz.baseY;
    if (!Number.isFinite(slope) || !Number.isFinite(originY)) {
      const entryX = originX - sinY * bridgeHalfLen;
      const entryZ = originZ - cosY * bridgeHalfLen;
      const exitX = originX + sinY * bridgeHalfLen;
      const exitZ = originZ + cosY * bridgeHalfLen;
      const yEntry = this._getWorldHeight(entryX, entryZ);
      const yExit = this._getWorldHeight(exitX, exitZ);
      slope = (yExit - yEntry) / (2 * bridgeHalfLen);
      originY = 0.5 * (yEntry + yExit) + 0.04;
    }

    const mod = createTrailFlexingPlanks(this.THREE, {
      bridgeLength: bridgeHalfLen * 2,
      bridgeWidth: bridgeHalfWidth * 2,
      plankCount: 24,
      textureSize: 256,
      includeCurbs: true,
      quality: this.quality,
    });
    mod.group.rotation.order = 'YXZ';
    mod.group.position.set(originX, originY, originZ);
    mod.group.rotation.set(-Math.atan(slope), yaw, 0);

    this.rootGroup.add(mod.group);
    this.bridgeZone = {
      module: mod,
      originX,
      originY,
      originZ,
      yaw,
      cosY,
      sinY,
      slope,
    };
  }

  /**
   * Per-frame update with distance culling and audio foley event flags.
   * @param {number} dt - Frame delta seconds
   * @param {object|null} bikeState - World-space bike state
   * @returns {{ creakIntensity: number, rockKicked: boolean, branchSnapped: boolean }}
   */
  update(dt, bikeState = null) {
    const out = {
      creakIntensity: 0,
      rockKicked: false,
      branchSnapped: false,
    };
    if (this.disposed) return out;

    const worldPos = extractWorldPos(bikeState);
    const worldVel = extractWorldVel(bikeState);

    // Cloud shadows & sunbeams
    if (this.cloudShadows && typeof this.cloudShadows.update === 'function') {
      this.cloudShadows.update(dt);
    }

    // Alpine creek water & nature life (distance-culled at 110m when bike pos known)
    if (this.creek) {
      const creekNear = !worldPos ||
        distSqXZ(worldPos.x, worldPos.z, this.creek.originX, this.creek.originZ) <= CREEK_CULL_DIST_SQ;
      if (creekNear) {
        if (this.creek.water && typeof this.creek.water.update === 'function') {
          this.creek.water.update(dt);
        }
        if (this.creek.life && typeof this.creek.life.update === 'function') {
          this.creek.life.update(dt);
        }
      }
    }

    // Interactive rock-garden stones (distance-culled at 45m)
    for (let i = 0; i < this.rockZones.length; i++) {
      const rz = this.rockZones[i];
      if (!worldPos) continue;
      if (distSqXZ(worldPos.x, worldPos.z, rz.originX, rz.originZ) > PHYSICS_CULL_DIST_SQ) {
        continue;
      }
      const localBike = buildLocalBikeState(bikeState, worldPos, worldVel, rz, false);
      rz.module.update(dt, localBike, rz.localGetHeight);

      const rocks = rz.module.rocks;
      if (Array.isArray(rocks)) {
        let kickedNow = 0;
        for (let r = 0; r < rocks.length; r++) {
          if (rocks[r].kicked) kickedNow++;
        }
        if (kickedNow > rz.kickedCount) {
          out.rockKicked = true;
        }
        rz.kickedCount = kickedNow;
      }
    }

    // Snapping dry pine branches (distance-culled at 45m)
    for (let i = 0; i < this.branchZones.length; i++) {
      const bz = this.branchZones[i];
      if (!worldPos) continue;
      if (distSqXZ(worldPos.x, worldPos.z, bz.originX, bz.originZ) > PHYSICS_CULL_DIST_SQ) {
        continue;
      }
      const localBike = buildLocalBikeState(bikeState, worldPos, worldVel, bz, false);
      bz.module.update(dt, localBike, bz.localGetHeight);

      const branches = bz.module.branches;
      if (Array.isArray(branches)) {
        let snappedNow = 0;
        for (let b = 0; b < branches.length; b++) {
          if (branches[b].snapped) snappedNow++;
        }
        if (snappedNow > bz.snappedCount) {
          out.branchSnapped = true;
        }
        bz.snappedCount = snappedNow;
      }
    }

    // Flexing North-Shore bridge planks (distance-culled at 45m)
    if (this.bridgeZone) {
      const br = this.bridgeZone;
      if (worldPos && distSqXZ(worldPos.x, worldPos.z, br.originX, br.originZ) <= PHYSICS_CULL_DIST_SQ) {
        const localBike = buildLocalBikeState(bikeState, worldPos, worldVel, br, true);
        br.module.update(dt, localBike);
        if (typeof br.module.getCreakIntensity === 'function') {
          out.creakIntensity = finiteOr(br.module.getCreakIntensity(), 0);
        }
      }
    }

    return out;
  }

  /**
   * Propagates quality preset ('low'|'medium'|'high'|'ultra') to all sub-modules.
   */
  setQuality(q) {
    this.quality = normalizeQuality(q);
    if (this.creek) {
      this.creek.water?.setQuality?.(this.quality);
      this.creek.life?.setQuality?.(this.quality);
    }
    this.cloudShadows?.setQuality?.(this.quality);
    for (let i = 0; i < this.rockZones.length; i++) {
      this.rockZones[i].module?.setQuality?.(this.quality);
    }
    for (let i = 0; i < this.branchZones.length; i++) {
      this.branchZones[i].module?.setQuality?.(this.quality);
    }
    this.bridgeZone?.module?.setQuality?.(this.quality);
  }

  /**
   * Resets kicked rocks & snapped branches in-place without leaking GPU memory.
   */
  reset() {
    for (let i = 0; i < this.rockZones.length; i++) {
      const rz = this.rockZones[i];
      if (typeof rz.module.reset === 'function') {
        rz.module.reset();
      } else {
        restoreRocks(rz.rockSnapshots);
        rz.module.clearParticles?.();
      }
      rz.kickedCount = 0;
    }
    for (let i = 0; i < this.branchZones.length; i++) {
      const bz = this.branchZones[i];
      if (typeof bz.module.reset === 'function') {
        bz.module.reset();
      } else {
        restoreBranches(bz.branchSnapshots);
      }
      bz.snappedCount = 0;
    }
    this.bridgeZone?.module?.reset?.();
  }

  /**
   * Disposes all sub-modules and removes rootGroup from the scene.
   */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;

    if (this.creek) {
      this.creek.water?.dispose?.();
      this.creek.life?.dispose?.();
      this.creek.env?.dispose?.();
      this.creek = null;
    }
    if (this.cloudShadows) {
      this.cloudShadows.dispose?.();
      this.cloudShadows = null;
    }
    for (let i = 0; i < this.rockZones.length; i++) {
      this.rockZones[i].module?.dispose?.();
    }
    this.rockZones.length = 0;

    for (let i = 0; i < this.branchZones.length; i++) {
      this.branchZones[i].module?.dispose?.();
    }
    this.branchZones.length = 0;

    if (this.bridgeZone) {
      this.bridgeZone.module?.dispose?.();
      this.bridgeZone = null;
    }

    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
    this.rootGroup.clear();
  }
}

export default V49WorldManager;
