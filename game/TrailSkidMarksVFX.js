/**
 * TrailSkidMarksVFX.js (v2 — Sculpted 3D Brake Ruts)
 * 100% offline, standalone Three.js ES module for realistic downhill MTB
 * tire skid marks & brake ruts on dirt/loam terrain.
 *
 * Key upgrades over v1:
 *  - 4-vertex sculpted 3D rut cross-section per row (raised pushed-up outer
 *    dirt berms flanking a recessed central trench; 3 quads / 6 tris per segment)
 *  - Tilted outward/inward berm-flank vertex normals so directional sunset light
 *    catches the sunlit lip and shades the opposite trench wall
 *  - Real PBR MeshStandardMaterial using shared color/normal/roughness maps
 *    from TrailSkidTextures.js (normalScale 1.45, roughness 1.0, metalness 0.04)
 *  - 4-component RGBA Float32BufferAttribute vertex colors for smooth strip
 *    start/end tapering and long-tail age fading over 24s
 *  - Physically responsive width (0.19m -> 0.44m), lip height, and arc-length V UVs
 *
 * Single draw call, pre-allocated ring-buffer BufferGeometry, zero per-frame
 * heap allocations inside addPoint() and update().
 */

import { createTrailSkidTextures } from './TrailSkidTextures.js';

const QUALITY_MAX_SEGMENTS = {
  low: 120,
  medium: 220,
  high: 360,
  ultra: 360,
};

const NORMAL_LIFT = 0.016;
const BASE_LIP_LIFT = 0.030;     // v57: taller displaced soil berms for stronger 3D silhouette
const TRENCH_LIFT = 0.002;       // v57: deeper compressed inner trench hugging trail surface
const MIN_STEP_DIST = 0.08;
const MAX_STEP_DIST = 2.5;
const DEFAULT_FADE_DURATION = 24.0;
const MIN_WIDTH = 0.15;          // v57: narrow braking rut (2.5" DH tire + berms)
const MAX_WIDTH = 0.34;          // v57: deep wide berm drift / hard-landing gouge
const REF_BASE_WIDTH = 0.16;
const UV_REPEAT_LENGTH = 0.62;   // Meters per full V tile (prevents lug stretch)

// 4-vertex cross-section layout across track width
const VERTS_PER_ROW = 4;
const VERTS_PER_SEG = VERTS_PER_ROW * 2; // 4 start + 4 end
const INDICES_PER_SEG = 18;              // 3 quads * 2 tris * 3 indices

const U_COORDS = [0.0, 0.28, 0.72, 1.0];
const X_OFFSETS = [-1.0, -0.44, 0.44, 1.0]; // Exact linear mapping: u * 2 - 1

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Create a standalone, GPU-optimized downhill MTB tire skid marks & sculpted
 * 3D brake ruts VFX system.
 *
 * @param {object} THREE - Three.js namespace object.
 * @param {object} [options] - Optional configuration:
 *   - quality: 'low' | 'medium' | 'high' | 'ultra' (default 'high')
 *   - maxSegments: explicit segment cap override
 *   - fadeDuration: seconds until a segment fades completely (default 24.0)
 *   - normalLift: base offset along terrain normal in meters (default 0.012)
 *   - maxStepDistance: auto-break strip if distance exceeds this (default 2.5)
 *   - minStepDistance: ignore micro steps below this (default 0.08)
 *   - uvRepeatLength: meters per texture V tile (default 0.85)
 *   - normalScale: normalMap intensity scalar or Vector2 (default 1.45)
 */
export function createTrailSkidMarks(THREE, options = {}) {
  const initialQuality = options.quality || 'high';
  const currentMaxSegments =
    options.maxSegments ??
    QUALITY_MAX_SEGMENTS[initialQuality] ??
    QUALITY_MAX_SEGMENTS.high;

  const fadeDuration =
    typeof options.fadeDuration === 'number' && options.fadeDuration > 0
      ? options.fadeDuration
      : DEFAULT_FADE_DURATION;
  const normalLift =
    typeof options.normalLift === 'number' ? options.normalLift : NORMAL_LIFT;
  const maxStepDist =
    typeof options.maxStepDistance === 'number'
      ? options.maxStepDistance
      : MAX_STEP_DIST;
  const minStepDist =
    typeof options.minStepDistance === 'number'
      ? options.minStepDistance
      : MIN_STEP_DIST;
  const uvRepeatLength =
    typeof options.uvRepeatLength === 'number' && options.uvRepeatLength > 0
      ? options.uvRepeatLength
      : UV_REPEAT_LENGTH;

  // --- Shared procedural PBR textures (color, normal, roughness) ---
  const textures = createTrailSkidTextures(THREE, options);

  const normalScaleVal =
    typeof options.normalScale === 'number' ? options.normalScale : 1.85;
  const normalScaleVec =
    options.normalScale && typeof options.normalScale.isVector2 !== 'undefined'
      ? options.normalScale
      : new THREE.Vector2(normalScaleVal, normalScaleVal);

  // --- Single-draw-call PBR material ---
  const material = new THREE.MeshStandardMaterial({
    map: textures && textures.colorMap ? textures.colorMap : undefined,
    normalMap: textures && textures.normalMap ? textures.normalMap : undefined,
    normalScale: normalScaleVec,
    roughnessMap:
      textures && textures.roughnessMap ? textures.roughnessMap : undefined,
    roughness: 1.0,
    metalness: 0.04,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    vertexColors: true,
    side: THREE.FrontSide,
  });

  // --- Pre-allocated ring-buffer state (zero allocations in addPoint/update) ---
  let maxSegs = currentMaxSegments;
  let positions = null;
  let normals = null;
  let uvs = null;
  let colors = null;
  let indices = null;
  let posAttr = null;
  let normAttr = null;
  let uvAttr = null;
  let colorAttr = null;
  let geometry = null;

  let segAge = null;
  let segActive = null;
  let segStartA = null;
  let segEndA = null;

  // Ring-buffer cursor
  let writeHead = 0;
  let lastEmittedIdx = -1;
  let activeCount = 0;

  // Previous cross-section scalars (no Vector3 heap allocations)
  let hasPrev = false;
  let isStripStart = false;
  let prevX = 0;
  let prevY = 0;
  let prevZ = 0;
  let prevNx = 0;
  let prevNy = 1;
  let prevNz = 0;
  let prevRx = 1;
  let prevRy = 0;
  let prevRz = 0;
  let prevHalfW = REF_BASE_WIDTH * 0.5;
  let prevV = 0;
  let prevIntensity = 1.0;
  let prevLipLift = BASE_LIP_LIFT;
  let prevTiltOut = 0.42;
  let prevTiltIn = 0.34;

  function allocateBuffers(capacity) {
    maxSegs = Math.max(8, Math.floor(capacity));
    const vertCount = maxSegs * VERTS_PER_SEG;
    const idxCount = maxSegs * INDICES_PER_SEG;

    positions = new Float32Array(vertCount * 3);
    normals = new Float32Array(vertCount * 3);
    uvs = new Float32Array(vertCount * 2);
    colors = new Float32Array(vertCount * 4); // RGBA for smooth vertex alpha fading
    indices =
      vertCount > 65535 ? new Uint32Array(idxCount) : new Uint16Array(idxCount);

    // Pre-wire 3 quads (6 triangles) per segment with CCW outward winding:
    //   Start row: v0 (left lip), v1 (left trench), v2 (right trench), v3 (right lip)
    //   End row:   v4 (left lip), v5 (left trench), v6 (right trench), v7 (right lip)
    for (let i = 0; i < maxSegs; i++) {
      const vBase = i * VERTS_PER_SEG;
      let iOff = i * INDICES_PER_SEG;
      for (let q = 0; q < 3; q++) {
        const s0 = vBase + q;
        const s1 = s0 + 1;
        const e0 = s0 + VERTS_PER_ROW;
        const e1 = s1 + VERTS_PER_ROW;
        indices[iOff++] = s0;
        indices[iOff++] = s1;
        indices[iOff++] = e0;
        indices[iOff++] = s1;
        indices[iOff++] = e1;
        indices[iOff++] = e0;
      }
    }

    const newGeo = new THREE.BufferGeometry();
    posAttr = new THREE.BufferAttribute(positions, 3);
    normAttr = new THREE.BufferAttribute(normals, 3);
    uvAttr = new THREE.BufferAttribute(uvs, 2);
    colorAttr = new THREE.BufferAttribute(colors, 4);

    if (THREE.DynamicDrawUsage !== undefined) {
      posAttr.setUsage(THREE.DynamicDrawUsage);
      normAttr.setUsage(THREE.DynamicDrawUsage);
      uvAttr.setUsage(THREE.DynamicDrawUsage);
      colorAttr.setUsage(THREE.DynamicDrawUsage);
    }

    newGeo.setAttribute('position', posAttr);
    newGeo.setAttribute('normal', normAttr);
    newGeo.setAttribute('uv', uvAttr);
    newGeo.setAttribute('color', colorAttr);
    newGeo.setIndex(new THREE.BufferAttribute(indices, 1));
    newGeo.setDrawRange(0, idxCount);

    segAge = new Float32Array(maxSegs);
    segActive = new Uint8Array(maxSegs);
    segStartA = new Float32Array(maxSegs);
    segEndA = new Float32Array(maxSegs);

    writeHead = 0;
    lastEmittedIdx = -1;
    activeCount = 0;
    hasPrev = false;
    isStripStart = false;
    prevV = 0;

    return newGeo;
  }

  geometry = allocateBuffers(currentMaxSegments);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'TrailSkidMarksVFX';
  mesh.frustumCulled = false; // dynamic world-space ring buffer
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.renderOrder = 2;

  /** Collapse positions and zero RGBA colors for an expired/cleared segment. */
  function clearSegment(idx) {
    const vBase = idx * VERTS_PER_SEG;
    const pBase = vBase * 3;
    const cBase = vBase * 4;
    for (let k = 0; k < VERTS_PER_SEG * 3; k++) positions[pBase + k] = 0;
    for (let k = 0; k < VERTS_PER_SEG * 4; k++) colors[cBase + k] = 0;
    segActive[idx] = 0;
    segAge[idx] = 0;
    segStartA[idx] = 0;
    segEndA[idx] = 0;
  }

  /**
   * Write a 4-vertex sculpted rut cross-section row (positions, tilted normals,
   * UVs, and RGBA colors) into the pre-allocated typed arrays.
   */
  function writeRow(
    vOffset,
    cx,
    cy,
    cz,
    nx,
    ny,
    nz,
    rx,
    ry,
    rz,
    halfW,
    lipLift,
    tiltOut,
    tiltIn,
    vCoord,
    baseShade,
    alpha
  ) {
    // Base center point lifted along terrain normal
    const bcx = cx + nx * normalLift;
    const bcy = cy + ny * normalLift;
    const bcz = cz + nz * normalLift;

    const trenchYOffset = TRENCH_LIFT;

    for (let k = 0; k < VERTS_PER_ROW; k++) {
      const vi = vOffset + k;
      const pBase = vi * 3;
      const uvBase = vi * 2;
      const cBase = vi * 4;

      const lat = X_OFFSETS[k] * halfW;
      const isOuter = k === 0 || k === 3;
      const lift = isOuter ? lipLift : trenchYOffset;

      positions[pBase] = bcx + rx * lat + nx * lift;
      positions[pBase + 1] = bcy + ry * lat + ny * lift;
      positions[pBase + 2] = bcz + rz * lat + nz * lift;

      // Tilted berm-flank normals:
      //  - k=0 (left outer lip):   tilted outward (-right)
      //  - k=1 (left trench edge): tilted inward  (+right)
      //  - k=2 (right trench edge):tilted inward  (-right)
      //  - k=3 (right outer lip):  tilted outward (+right)
      let tilt = 0;
      if (k === 0) tilt = -tiltOut;
      else if (k === 1) tilt = tiltIn;
      else if (k === 2) tilt = -tiltIn;
      else tilt = tiltOut;

      let vnx = nx + rx * tilt;
      let vny = ny + ry * tilt;
      let vnz = nz + rz * tilt;
      const vnLen = Math.hypot(vnx, vny, vnz);
      if (vnLen > 1e-5) {
        vnx /= vnLen;
        vny /= vnLen;
        vnz /= vnLen;
      } else {
        vnx = nx;
        vny = ny;
        vnz = nz;
      }
      normals[pBase] = vnx;
      normals[pBase + 1] = vny;
      normals[pBase + 2] = vnz;

      // UVs (arc-length scaled V prevents tire lug stretching)
      uvs[uvBase] = U_COORDS[k];
      uvs[uvBase + 1] = vCoord;

      // Subtle cross-section AO: slightly brighter dusty lip, darker recessed trench
      const profileShade = isOuter ? baseShade * 1.04 : baseShade * 0.90;
      const cr = profileShade;
      const cg = profileShade * 0.98;
      const cb = profileShade * 0.94;
      colors[cBase] = cr > 1.0 ? 1.0 : cr;
      colors[cBase + 1] = cg > 1.0 ? 1.0 : cg;
      colors[cBase + 2] = cb > 1.0 ? 1.0 : cb;
      colors[cBase + 3] = alpha;
    }
  }

  /**
   * Feather-taper the trailing edge of the current strip so stops/jumps never
   * leave a harsh cut-off edge.
   */
  function endStrip() {
    if (lastEmittedIdx >= 0 && segActive[lastEmittedIdx] === 1) {
      segEndA[lastEmittedIdx] = 0;
      const endStartVert = lastEmittedIdx * VERTS_PER_SEG + VERTS_PER_ROW;
      for (let k = 0; k < VERTS_PER_ROW; k++) {
        colors[(endStartVert + k) * 4 + 3] = 0;
      }
      colorAttr.needsUpdate = true;
    }
    hasPrev = false;
    isStripStart = false;
    lastEmittedIdx = -1;
  }

  /**
   * Append a terrain-conforming sculpted 3D rut sample.
   * Zero heap allocations.
   */
  function addPoint(
    x,
    y,
    z,
    nx = 0,
    ny = 1,
    nz = 0,
    dirX = 0,
    dirZ = 1,
    intensity = 1.0,
    slipRatio = 0.4,
    baseWidth = REF_BASE_WIDTH,
    impactFactor = 0.0
  ) {
    // Safely normalize terrain normal
    let nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-5) {
      nx = 0;
      ny = 1;
      nz = 0;
      nLen = 1;
    }
    const nnx = nx / nLen;
    const nny = ny / nLen;
    const nnz = nz / nLen;

    const inten = clamp(intensity, 0, 1);
    const slip = clamp(slipRatio, 0, 1);
    const imp = clamp(impactFactor, 0, 1);

    // Physically responsive width: 0.15m (braking rut) -> 0.34m+ (berm carve / hard landing)
    const rawW = MIN_WIDTH + Math.max(slip, imp * 0.85) * (MAX_WIDTH - MIN_WIDTH);
    const widthScale = baseWidth > 0 ? baseWidth / REF_BASE_WIDTH : 1.0;
    const halfW = clamp(rawW * widthScale, MIN_WIDTH, MAX_WIDTH * 1.15) * 0.5;

    // Berm lip elevation scales with intensity, slip, and landing impact
    const lipFactor = inten * (0.65 + 0.65 * slip + 0.45 * imp);
    const lipLift = BASE_LIP_LIFT * lipFactor;

    // Steeper flank normal tilt catches raking low-angle sunlight cleanly
    const tiltOut = 0.32 + clamp(lipFactor, 0, 1.4) * 0.32;
    const tiltIn = 0.28 + clamp(lipFactor, 0, 1.4) * 0.28;

    // Distance gate vs previous sample
    if (hasPrev) {
      const dx = x - prevX;
      const dy = y - prevY;
      const dz = z - prevZ;
      const dist = Math.hypot(dx, dy, dz);

      if (dist > maxStepDist) {
        // Rider jumped/teleported -> break cleanly with feathered trailing end
        endStrip();
      } else if (dist < minStepDist) {
        return;
      }
    }

    // Forward vector projected onto terrain tangent plane
    let fx = hasPrev ? x - prevX : dirX;
    let fy = hasPrev ? y - prevY : 0;
    let fz = hasPrev ? z - prevZ : dirZ;

    const fDotN = fx * nnx + fy * nny + fz * nnz;
    fx -= fDotN * nnx;
    fy -= fDotN * nny;
    fz -= fDotN * nnz;

    let fLen = Math.hypot(fx, fy, fz);
    if (fLen < 1e-5) {
      fx = dirX;
      fy = 0;
      fz = dirZ;
      const dDotN = fx * nnx + fy * nny + fz * nnz;
      fx -= dDotN * nnx;
      fy -= dDotN * nny;
      fz -= dDotN * nnz;
      fLen = Math.hypot(fx, fy, fz);
      if (fLen < 1e-5) {
        fx = 0;
        fy = 0;
        fz = 1;
        fLen = 1;
      }
    }
    fx /= fLen;
    fy /= fLen;
    fz /= fLen;

    // Right vector = fwd × normal (pairs with CCW index winding for +normal)
    let rx = fy * nnz - fz * nny;
    let ry = fz * nnx - fx * nnz;
    let rz = fx * nny - fy * nnx;
    const rLen = Math.hypot(rx, ry, rz);
    if (rLen < 1e-5) {
      rx = 1;
      ry = 0;
      rz = 0;
    } else {
      rx /= rLen;
      ry /= rLen;
      rz /= rLen;
    }

    // Record anchor for new strip start; emit geometry on next valid step
    if (!hasPrev) {
      hasPrev = true;
      isStripStart = true;
      prevX = x;
      prevY = y;
      prevZ = z;
      prevNx = nnx;
      prevNy = nny;
      prevNz = nnz;
      prevRx = rx;
      prevRy = ry;
      prevRz = rz;
      prevHalfW = halfW;
      prevV = 0;
      prevIntensity = inten;
      prevLipLift = lipLift;
      prevTiltOut = tiltOut;
      prevTiltIn = tiltIn;
      lastEmittedIdx = -1;
      return;
    }

    // True 3D arc-length V progression so tire lugs never stretch or compress
    const dx = x - prevX;
    const dy = y - prevY;
    const dz = z - prevZ;
    const stepDist = Math.hypot(dx, dy, dz);
    const currV = prevV + stepDist / uvRepeatLength;

    const idx = writeHead;
    writeHead = (writeHead + 1) % maxSegs;
    if (segActive[idx] === 0) activeCount++;

    const startShade = 1.0 - prevIntensity * 0.26;
    const endShade = 1.0 - inten * 0.26;
    const startAlpha = isStripStart
      ? 0.0
      : clamp(0.18 + prevIntensity * 0.80, 0, 1);
    const endAlpha = clamp(0.18 + inten * 0.80, 0, 1);

    const vBase = idx * VERTS_PER_SEG;

    // Start cross-section (v0..v3)
    writeRow(
      vBase,
      prevX,
      prevY,
      prevZ,
      prevNx,
      prevNy,
      prevNz,
      prevRx,
      prevRy,
      prevRz,
      prevHalfW,
      prevLipLift,
      prevTiltOut,
      prevTiltIn,
      prevV,
      startShade,
      startAlpha
    );

    // End cross-section (v4..v7)
    writeRow(
      vBase + VERTS_PER_ROW,
      x,
      y,
      z,
      nnx,
      nny,
      nnz,
      rx,
      ry,
      rz,
      halfW,
      lipLift,
      tiltOut,
      tiltIn,
      currV,
      endShade,
      endAlpha
    );

    segActive[idx] = 1;
    segAge[idx] = 0;
    segStartA[idx] = startAlpha;
    segEndA[idx] = endAlpha;

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;

    lastEmittedIdx = idx;
    isStripStart = false;
    prevX = x;
    prevY = y;
    prevZ = z;
    prevNx = nnx;
    prevNy = nny;
    prevNz = nnz;
    prevRx = rx;
    prevRy = ry;
    prevRz = rz;
    prevHalfW = halfW;
    prevV = currV;
    prevIntensity = inten;
    prevLipLift = lipLift;
    prevTiltOut = tiltOut;
    prevTiltIn = tiltIn;
  }

  /**
   * Smoothly fade old segments over fadeDuration seconds (default 24s).
   * Zero heap allocations.
   */
  function update(dt) {
    if (dt <= 0 || activeCount === 0) return;
    let dirty = false;
    const invDuration = 1.0 / fadeDuration;

    for (let i = 0; i < maxSegs; i++) {
      if (segActive[i] === 0) continue;

      const age = segAge[i] + dt;
      segAge[i] = age;

      if (age >= fadeDuration) {
        clearSegment(i);
        activeCount--;
        dirty = true;
        continue;
      }

      const normAge = age * invDuration; // 0..1
      // Stay crisp for the first 45% of lifetime, then smoothstep fade to 0
      if (normAge > 0.45) {
        const t = (normAge - 0.45) / 0.55;
        const fade = 1.0 - t * t * (3 - 2 * t);
        const sa = segStartA[i] * fade;
        const ea = segEndA[i] * fade;
        const cBase = i * VERTS_PER_SEG * 4;
        // Start row (v0..v3)
        colors[cBase + 3] = sa;
        colors[cBase + 7] = sa;
        colors[cBase + 11] = sa;
        colors[cBase + 15] = sa;
        // End row (v4..v7)
        colors[cBase + 19] = ea;
        colors[cBase + 23] = ea;
        colors[cBase + 27] = ea;
        colors[cBase + 31] = ea;
        dirty = true;
      }
    }

    if (dirty) {
      colorAttr.needsUpdate = true;
    }
  }

  /** Clear all skid marks and reset the ring buffer without reallocating. */
  function reset() {
    for (let i = 0; i < maxSegs; i++) {
      clearSegment(i);
    }
    writeHead = 0;
    lastEmittedIdx = -1;
    activeCount = 0;
    hasPrev = false;
    isStripStart = false;
    prevV = 0;
    posAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;
  }

  /**
   * Switch quality preset ('low' = 120, 'medium' = 220, 'high'/'ultra' = 360).
   * Disposes old geometry safely and keeps the mesh reference stable.
   */
  function setQuality(level) {
    const target =
      QUALITY_MAX_SEGMENTS[level] ??
      (typeof level === 'number' && level > 0
        ? Math.floor(level)
        : QUALITY_MAX_SEGMENTS.high);
    if (target === maxSegs) return;

    const oldGeo = geometry;
    geometry = allocateBuffers(target);
    mesh.geometry = geometry;
    if (oldGeo) oldGeo.dispose();
  }

  /** Free GPU buffers, material, and shared procedural textures. */
  function dispose() {
    if (geometry) {
      geometry.dispose();
      geometry = null;
    }
    if (textures && typeof textures.dispose === 'function') {
      textures.dispose();
    }
    material.dispose();
  }

  return {
    mesh,
    addPoint,
    endStrip,
    update,
    reset,
    setQuality,
    dispose,
  };
}
