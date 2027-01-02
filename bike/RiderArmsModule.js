/**
 * RiderArmsModule.js — APEX DH-29 Rider V3
 * Arms, Articulated Carbon/D3O Elbow Guards & Pro MTB 1-Finger Braking Gloves
 *
 * Zero external assets/CDNs — 100% procedural Three.js geometry + high-res
 * offscreen <canvas> PBR textures.
 *
 * Coordinate system: Y-up, +Z forward, +X rider left, -X rider right (meters).
 * Added as a child of torsoGroup (inside bodyPivot at baseBodyPos = (0, 1.04, -0.27)).
 */

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

// ---------------------------------------------------------------------------
// High-Res Procedural Canvas PBR Texture Generators
// ---------------------------------------------------------------------------

function makeCanvas(width, height) {
  if (typeof document !== 'undefined' && document.createElement) {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }
  return null;
}

function configureTexture(THREE, canvas, { srgb = false, repeatX = 1, repeatY = 1, anisotropy = 4 } = {}) {
  if (!canvas) return null;
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (srgb && 'SRGBColorSpace' in THREE) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createJerseySleeveTextures(THREE) {
  const origW = 1024;
  const origH = 1024;
  const W = 512;
  const H = 512;

  // Albedo
  const cMap = makeCanvas(W, H);
  // Bump
  const cBump = makeCanvas(W, H);
  // Roughness
  const cRough = makeCanvas(W, H);

  if (cMap && cBump && cRough) {
    const ctx = cMap.getContext('2d');
    const btx = cBump.getContext('2d');
    const rtx = cRough.getContext('2d');

    ctx.scale(W / origW, H / origH);
    btx.scale(W / origW, H / origH);
    rtx.scale(W / origW, H / origH);

    // Base charcoal breathable micro-mesh (lifted for shadow legibility)
    ctx.fillStyle = '#22262e';
    ctx.fillRect(0, 0, origW, origH);
    btx.fillStyle = '#7c7c7c';
    btx.fillRect(0, 0, origW, origH);
    rtx.fillStyle = '#d4d4d4'; // matte cloth ~0.83
    rtx.fillRect(0, 0, origW, origH);

    // Subtle vertical tonal gradient (slightly darker near elbow/cuff)
    const grad = ctx.createLinearGradient(0, 0, 0, origH);
    grad.addColorStop(0.0, 'rgba(34, 38, 48, 0.25)');
    grad.addColorStop(0.45, 'rgba(19, 21, 27, 0.0)');
    grad.addColorStop(0.85, 'rgba(10, 12, 16, 0.35)');
    grad.addColorStop(1.0, 'rgba(8, 10, 14, 0.48)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, origW, origH);

    // Breathable diamond/hex micro-mesh knit pattern
    const step = 8;
    for (let y = 0; y < origH; y += step) {
      const offset = ((y / step) % 2) * (step * 0.5);
      for (let x = -step; x < origW + step; x += step) {
        const px = x + offset;
        ctx.fillStyle = 'rgba(255,255,255,0.025)';
        ctx.fillRect(px, y, 2, 2);
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        ctx.fillRect(px + 2, y + 3, 2, 2);

        btx.fillStyle = '#929292';
        btx.fillRect(px, y, 3, 2);
        btx.fillStyle = '#5a5a5a';
        btx.fillRect(px + 2, y + 3, 3, 3);
      }
    }

    // Diagonal fabric weave micro-ribs
    ctx.strokeStyle = 'rgba(255,255,255,0.018)';
    ctx.lineWidth = 1;
    btx.strokeStyle = 'rgba(255,255,255,0.08)';
    btx.lineWidth = 1;
    for (let i = -origH; i < origW + origH; i += 24) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + origH * 0.35, origH);
      ctx.stroke();

      btx.beginPath();
      btx.moveTo(i, 0);
      btx.lineTo(i + origH * 0.35, origH);
      btx.stroke();
    }

    // Racing stripe chevrons — brushed titanium + electric rose #ff4d8d
    const drawBand = (yCenter, thickness, skew, color, roughHex) => {
      ctx.save();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, yCenter - thickness * 0.5);
      ctx.lineTo(origW * 0.5, yCenter - thickness * 0.5 + skew);
      ctx.lineTo(origW, yCenter - thickness * 0.5);
      ctx.lineTo(origW, yCenter + thickness * 0.5);
      ctx.lineTo(origW * 0.5, yCenter + thickness * 0.5 + skew);
      ctx.lineTo(0, yCenter + thickness * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      rtx.save();
      rtx.fillStyle = roughHex;
      rtx.beginPath();
      rtx.moveTo(0, yCenter - thickness * 0.5);
      rtx.lineTo(origW * 0.5, yCenter - thickness * 0.5 + skew);
      rtx.lineTo(origW, yCenter - thickness * 0.5);
      rtx.lineTo(origW, yCenter + thickness * 0.5);
      rtx.lineTo(origW * 0.5, yCenter + thickness * 0.5 + skew);
      rtx.lineTo(0, yCenter + thickness * 0.5);
      rtx.closePath();
      rtx.fill();
      rtx.restore();

      btx.save();
      btx.fillStyle = '#a0a0a0';
      btx.beginPath();
      btx.moveTo(0, yCenter - thickness * 0.5);
      btx.lineTo(origW * 0.5, yCenter - thickness * 0.5 + skew);
      btx.lineTo(origW, yCenter - thickness * 0.5);
      btx.lineTo(origW, yCenter + thickness * 0.5);
      btx.lineTo(origW * 0.5, yCenter + thickness * 0.5 + skew);
      btx.lineTo(0, yCenter + thickness * 0.5);
      btx.closePath();
      btx.fill();
      btx.restore();
    };

    // Upper sleeve titanium + rose racing bands
    drawBand(220, 44, -26, '#a9b3c2', '#7a7a7a');
    drawBand(256, 12, -26, '#22262e', '#c8c8c8');
    drawBand(276, 20, -26, '#ff4d8d', '#828282');

    // Subtle forearm accent bands
    drawBand(760, 18, 18, '#8d97a8', '#808080');
    drawBand(788, 10, 18, '#ff4d8d', '#7c7c7c');

    // Subtle brushed grain across titanium stripe
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 60; i++) {
      const yy = 195 + Math.random() * 48;
      ctx.beginPath();
      ctx.moveTo(0, yy);
      ctx.lineTo(origW, yy - 12);
      ctx.stroke();
    }

    // Flatlock seam stitching lines (inner/outer sleeve seams at u=0.0, 0.5)
    for (const sx of [20, origW * 0.5, origW - 20]) {
      ctx.strokeStyle = '#252a36';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, origH);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 77, 141, 0.35)';
      ctx.setLineDash([7, 7]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, origH);
      ctx.stroke();
      ctx.setLineDash([]);

      btx.strokeStyle = '#b4b4b4';
      btx.lineWidth = 6;
      btx.beginPath();
      btx.moveTo(sx, 0);
      btx.lineTo(sx, origH);
      btx.stroke();
    }

    // Outer forearm wordmark: APEX (placed twice vertically so upper/lower sleeves stay clean)
    const drawWordmark = (cx, cy, scale = 1.0) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.transform(1, 0, -0.22, 1, 0, 0); // subtle italic lean

      // Subtle dark backing halo for crisp legibility
      ctx.font = '900 72px "Arial Black", "Helvetica Neue", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#dfe6f0';
      ctx.fillText('APEX', 0, 0);

      // Electric-rose speed slash underline
      ctx.fillStyle = '#ff4d8d';
      ctx.fillRect(-102, 34, 150, 7);
      ctx.fillStyle = '#b8c2d1';
      ctx.fillRect(54, 34, 48, 7);

      ctx.font = '700 18px "Helvetica Neue", Arial, sans-serif';
      ctx.fillStyle = '#9aa4b5';
      ctx.fillText('DH-29  WORLD CUP SPEC', 0, 56);
      ctx.restore();

      rtx.save();
      rtx.translate(cx, cy);
      rtx.scale(scale, scale);
      rtx.transform(1, 0, -0.22, 1, 0, 0);
      rtx.font = '900 72px "Arial Black", "Helvetica Neue", Arial, sans-serif';
      rtx.textAlign = 'center';
      rtx.textBaseline = 'middle';
      rtx.fillStyle = '#858585';
      rtx.fillText('APEX', 0, 0);
      rtx.restore();
    };

    // Place wordmark at outer face (u ≈ 0.25 and u ≈ 0.75) so either side reads cleanly
    drawWordmark(origW * 0.25, 520, 0.92);
    drawWordmark(origW * 0.75, 520, 0.92);

    // Subtle drape crease shadows near elbow bend zone (top and bottom regions)
    for (const cy of [95, 130, 890, 925, 955]) {
      const g = ctx.createLinearGradient(0, cy - 16, 0, cy + 16);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.5, 'rgba(0,0,0,0.22)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, cy - 16, origW, 32);

      const bg = btx.createLinearGradient(0, cy - 14, 0, cy + 14);
      bg.addColorStop(0, 'rgba(128,128,128,0)');
      bg.addColorStop(0.5, 'rgba(60,60,60,0.6)');
      bg.addColorStop(1, 'rgba(128,128,128,0)');
      btx.fillStyle = bg;
      btx.fillRect(0, cy - 14, origW, 28);
    }
  }

  return {
    map: configureTexture(THREE, cMap, { srgb: true, anisotropy: 8 }),
    bumpMap: configureTexture(THREE, cBump, { anisotropy: 4 }),
    roughnessMap: configureTexture(THREE, cRough, { anisotropy: 4 }),
  };
}

function createCarbonWeaveTextures(THREE) {
  const S = 512;
  const cMap = makeCanvas(S, S);
  const cBump = makeCanvas(S, S);
  const cRough = makeCanvas(S, S);

  if (cMap && cBump && cRough) {
    const ctx = cMap.getContext('2d');
    const btx = cBump.getContext('2d');
    const rtx = cRough.getContext('2d');

    ctx.fillStyle = '#12141a';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#707070';
    btx.fillRect(0, 0, S, S);
    rtx.fillStyle = '#525252';
    rtx.fillRect(0, 0, S, S);

    const tile = 16;
    for (let y = 0; y < S; y += tile) {
      for (let x = 0; x < S; x += tile) {
        const idx = ((x / tile) + (y / tile)) % 4;
        const isWarp = idx < 2;

        if (isWarp) {
          const g = ctx.createLinearGradient(x, y, x + tile, y);
          g.addColorStop(0, '#0f1116');
          g.addColorStop(0.5, '#2b303c');
          g.addColorStop(1, '#101218');
          ctx.fillStyle = g;
          ctx.fillRect(x, y, tile, tile - 1);

          btx.fillStyle = '#a8a8a8';
          btx.fillRect(x + 1, y + 1, tile - 2, tile - 2);
          rtx.fillStyle = '#383838';
          rtx.fillRect(x, y, tile, tile);
        } else {
          const g = ctx.createLinearGradient(x, y, x, y + tile);
          g.addColorStop(0, '#0c0e13');
          g.addColorStop(0.5, '#222631');
          g.addColorStop(1, '#0e1015');
          ctx.fillStyle = g;
          ctx.fillRect(x, y, tile - 1, tile);

          btx.fillStyle = '#858585';
          btx.fillRect(x + 1, y + 1, tile - 2, tile - 2);
          rtx.fillStyle = '#5e5e5e';
          rtx.fillRect(x, y, tile, tile);
        }
      }
    }
  }

  return {
    map: configureTexture(THREE, cMap, { srgb: true, repeatX: 2.2, repeatY: 2.2, anisotropy: 8 }),
    bumpMap: configureTexture(THREE, cBump, { repeatX: 2.2, repeatY: 2.2, anisotropy: 4 }),
    roughnessMap: configureTexture(THREE, cRough, { repeatX: 2.2, repeatY: 2.2, anisotropy: 4 }),
  };
}

function createPerforatedNeopreneTextures(THREE) {
  const S = 512;
  const cMap = makeCanvas(S, S);
  const cBump = makeCanvas(S, S);

  if (cMap && cBump) {
    const ctx = cMap.getContext('2d');
    const btx = cBump.getContext('2d');

    ctx.fillStyle = '#22262e';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#909090';
    btx.fillRect(0, 0, S, S);

    const step = 16;
    for (let y = 0; y < S; y += step) {
      const off = ((y / step) % 2) * (step * 0.5);
      for (let x = 0; x < S; x += step) {
        const px = (x + off) % S;
        ctx.fillStyle = '#0a0b0f';
        ctx.beginPath();
        ctx.arc(px, y + step * 0.5, 3.2, 0, Math.PI * 2);
        ctx.fill();

        btx.fillStyle = '#2a2a2a';
        btx.beginPath();
        btx.arc(px, y + step * 0.5, 3.5, 0, Math.PI * 2);
        btx.fill();
      }
    }
  }

  return {
    map: configureTexture(THREE, cMap, { srgb: true, repeatX: 2.5, repeatY: 1.5, anisotropy: 4 }),
    bumpMap: configureTexture(THREE, cBump, { repeatX: 2.5, repeatY: 1.5, anisotropy: 4 }),
  };
}

function createGloveTextures(THREE) {
  const S = 512;
  const cMap = makeCanvas(S, S);
  const cBump = makeCanvas(S, S);

  if (cMap && cBump) {
    const ctx = cMap.getContext('2d');
    const btx = cBump.getContext('2d');

    ctx.fillStyle = '#22262e';
    ctx.fillRect(0, 0, S, S);
    btx.fillStyle = '#7e7e7e';
    btx.fillRect(0, 0, S, S);

    // Technical ripstop micro-grid
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 1;
    btx.strokeStyle = '#9a9a9a';
    btx.lineWidth = 1;
    for (let i = 0; i < S; i += 16) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, S); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(S, i); ctx.stroke();
      btx.beginPath(); btx.moveTo(i, 0); btx.lineTo(i, S); btx.stroke();
      btx.beginPath(); btx.moveTo(0, i); btx.lineTo(S, i); btx.stroke();
    }

    // Diagonal contrast speed line & rose bar-tack stitch motif
    ctx.strokeStyle = '#ff4d8d';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(80, 120);
    ctx.lineTo(432, 120);
    ctx.stroke();

    ctx.strokeStyle = '#8d97a8';
    ctx.setLineDash([10, 8]);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(60, 145);
    ctx.lineTo(452, 145);
    ctx.stroke();
    ctx.setLineDash([]);

    // Small embossed APEX wordmark
    ctx.save();
    ctx.translate(256, 260);
    ctx.transform(1, 0, -0.2, 1, 0, 0);
    ctx.font = '900 54px "Arial Black", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#c8d0dc';
    ctx.fillText('APEX', 0, 0);
    ctx.restore();
  }

  return {
    map: configureTexture(THREE, cMap, { srgb: true, anisotropy: 4 }),
    bumpMap: configureTexture(THREE, cBump, { anisotropy: 4 }),
  };
}

// ---------------------------------------------------------------------------
// Custom Procedural Geometry Helpers
// ---------------------------------------------------------------------------

/**
 * Watertight sculpted elliptical sleeve/limb running along local +Y from 0..length.
 * profileFn(t) returns { rx, rz, ox = 0, oz = 0 } where t in [0, 1].
 */
function createSculptedSleeveGeometry(THREE, length, radialSegs, heightSegs, profileFn) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let iy = 0; iy <= heightSegs; iy++) {
    const t = iy / heightSegs;
    const y = t * length;
    const p = profileFn(t);
    const ox = p.ox || 0;
    const oz = p.oz || 0;

    for (let ix = 0; ix <= radialSegs; ix++) {
      const u = ix / radialSegs;
      const theta = u * Math.PI * 2;
      const x = ox + Math.cos(theta) * p.rx;
      const z = oz + Math.sin(theta) * p.rz;
      positions.push(x, y, z);
      uvs.push(u, 1 - t);
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = (iy + 1) * stride + ix;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Curved ergonomic armor skid-plate shell with thickness, centered around +Z.
 * Used for the Fox Launch Pro / POC VPD style carbon elbow guard cap.
 */
function createCurvedArmorShellGeometry(THREE, {
  width = 0.088,
  height = 0.118,
  arcAngle = 1.65,
  radius = 0.056,
  thickness = 0.008,
  segU = 18,
  segV = 16,
  ridgeAmp = 0.0045,
} = {}) {
  const positions = [];
  const uvs = [];
  const indices = [];

  const halfH = height * 0.5;
  const evalPoint = (u, v, isOuter) => {
    // u in [-1, 1] across width/arc, v in [-1, 1] bottom->top
    const profileTaper = 1.0 - 0.24 * v * v;
    const ang = u * arcAngle * 0.5 * (0.86 + 0.14 * (1 - v * v));
    // Sculpted longitudinal dome + slight elbow cup wrap
    const cup = Math.cos(v * Math.PI * 0.48) * 0.014;
    const ridge = Math.exp(-u * u * 14.0) * (1.0 - 0.55 * v * v) * ridgeAmp;
    // Chamfer edge bevel drop-off near perimeter
    const edgeDist = Math.max(Math.abs(u), Math.abs(v));
    const bevel = edgeDist > 0.82 ? ((edgeDist - 0.82) / 0.18) * thickness * 0.72 : 0;

    const r = radius * profileTaper + cup + (isOuter ? thickness + ridge - bevel : 0);
    const x = Math.sin(ang) * r;
    const z = Math.cos(ang) * r - radius * 0.65;
    const y = v * halfH * (1.0 - 0.08 * u * u);
    return [x, y, z];
  };

  // Outer vertices
  const outerOffset = 0;
  for (let iv = 0; iv <= segV; iv++) {
    const vt = iv / segV;
    const v = vt * 2 - 1;
    for (let iu = 0; iu <= segU; iu++) {
      const ut = iu / segU;
      const u = ut * 2 - 1;
      const [x, y, z] = evalPoint(u, v, true);
      positions.push(x, y, z);
      uvs.push(ut, vt);
    }
  }

  // Inner vertices
  const innerOffset = (segU + 1) * (segV + 1);
  for (let iv = 0; iv <= segV; iv++) {
    const vt = iv / segV;
    const v = vt * 2 - 1;
    for (let iu = 0; iu <= segU; iu++) {
      const ut = iu / segU;
      const u = ut * 2 - 1;
      const [x, y, z] = evalPoint(u, v, false);
      positions.push(x, y, z);
      uvs.push(ut, vt);
    }
  }

  const stride = segU + 1;
  // Outer surface
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = outerOffset + iv * stride + iu;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }
  // Inner surface (reversed winding)
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = innerOffset + iv * stride + iu;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }
  // Stitch perimeter edges so shell is solid
  for (let iu = 0; iu < segU; iu++) {
    // Bottom edge (iv = 0)
    const o0 = outerOffset + iu;
    const o1 = o0 + 1;
    const i0 = innerOffset + iu;
    const i1 = i0 + 1;
    indices.push(o0, i0, o1);
    indices.push(o1, i0, i1);
    // Top edge (iv = segV)
    const to0 = outerOffset + segV * stride + iu;
    const to1 = to0 + 1;
    const ti0 = innerOffset + segV * stride + iu;
    const ti1 = ti0 + 1;
    indices.push(to0, to1, ti0);
    indices.push(to1, ti1, ti0);
  }
  for (let iv = 0; iv < segV; iv++) {
    // Left edge (iu = 0)
    const o0 = outerOffset + iv * stride;
    const o1 = o0 + stride;
    const i0 = innerOffset + iv * stride;
    const i1 = i0 + stride;
    indices.push(o0, o1, i0);
    indices.push(o1, i1, i0);
    // Right edge (iu = segU)
    const ro0 = outerOffset + iv * stride + segU;
    const ro1 = ro0 + stride;
    const ri0 = innerOffset + iv * stride + segU;
    const ri1 = ri0 + stride;
    indices.push(ro0, ri0, ro1);
    indices.push(ro1, ri0, ri1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Helper to create a segment connecting p0 -> p1 with tapered capsule-like profile.
 */
function createBoneSegment(THREE, p0, p1, r0, r1, mat, radialSegs = 10, trackGeo) {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(r1, r0, len, radialSegs, 1);
  if (trackGeo) trackGeo.push(geo);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.addVectors(p0, p1).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Creates a cleanly articulated finger from an array of 3D joint positions
 * with rounded knuckle spheres and silicone print tip pad.
 */
function createArticulatedFinger(THREE, points, radii, fingerMat, knuckleMat, tipMat, trackGeo) {
  const group = new THREE.Group();
  const sphereCache = [];

  for (let i = 0; i < points.length; i++) {
    const isTip = i === points.length - 1;
    const r = radii[i];
    const sGeo = new THREE.SphereGeometry(isTip ? r * 1.02 : r * 1.08, 8, 6);
    trackGeo.push(sGeo);
    const mat = isTip ? tipMat : (i === 0 ? knuckleMat : fingerMat);
    const joint = new THREE.Mesh(sGeo, mat);
    joint.position.copy(points[i]);
    joint.castShadow = true;
    joint.receiveShadow = true;
    group.add(joint);
    sphereCache.push(joint);

    if (i < points.length - 1) {
      const seg = createBoneSegment(
        THREE,
        points[i],
        points[i + 1],
        radii[i],
        radii[i + 1],
        fingerMat,
        8,
        trackGeo
      );
      group.add(seg);
    }
  }
  return group;
}

// ---------------------------------------------------------------------------
// Main Exported Builder
// ---------------------------------------------------------------------------

/**
 * Build Rider V3 Arms, Articulated Carbon/D3O Elbow Guards & Pro MTB Gloves.
 *
 * @param {object} THREE - Three.js module namespace
 * @param {object} [opts]
 * @param {THREE.Vector3} [opts.baseBodyPos] - bodyPivot origin (default (0, 1.04, -0.27))
 * @returns {{ armsGroup: THREE.Group, armRigs: Array, dispose: Function }}
 */
export function buildRiderArms(THREE, opts = {}) {
  const baseBodyPos = opts.baseBodyPos
    ? opts.baseBodyPos.clone()
    : new THREE.Vector3(0, 1.04, -0.27);

  const rel = (x, y, z) =>
    new THREE.Vector3(x - baseBodyPos.x, y - baseBodyPos.y, z - baseBodyPos.z);

  const geometries = [];
  const materials = [];
  const textures = [];
  const trackGeo = (g) => { geometries.push(g); return g; };
  const trackMat = (m) => { materials.push(m); return m; };
  const trackTex = (t) => { if (t) textures.push(t); return t; };

  // --- Procedural PBR Textures ---
  const sleeveTex = createJerseySleeveTextures(THREE);
  trackTex(sleeveTex.map);
  trackTex(sleeveTex.bumpMap);
  trackTex(sleeveTex.roughnessMap);

  const carbonTex = createCarbonWeaveTextures(THREE);
  trackTex(carbonTex.map);
  trackTex(carbonTex.bumpMap);
  trackTex(carbonTex.roughnessMap);

  const neoTex = createPerforatedNeopreneTextures(THREE);
  trackTex(neoTex.map);
  trackTex(neoTex.bumpMap);

  const gloveTex = createGloveTextures(THREE);
  trackTex(gloveTex.map);
  trackTex(gloveTex.bumpMap);

  // --- Sunset Fresnel Rim-Light Shader Hook (Point 4: shadow separation) ---
  const applySunsetRimLight = (mat, cacheKey = 'rider-arms-sunset-rim-v1') => {
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
        {
          vec3 _rimN = normalize(normal);
          vec3 _rimV = normalize(vViewPosition);
          float _rimFresnel = pow(1.0 - clamp(dot(_rimN, _rimV), 0.0, 1.0), 2.8);
          float _rimUpBias = smoothstep(-0.2, 0.75, _rimN.y);
          gl_FragColor.rgb += vec3(1.0, 0.72, 0.48) * (_rimFresnel * _rimUpBias) * 0.28;
        }`
      );
    };
    mat.customProgramCacheKey = () => cacheKey;
    return mat;
  };

  // --- Materials ---
  const jerseyMat = trackMat(applySunsetRimLight(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: sleeveTex.map,
    bumpMap: sleeveTex.bumpMap,
    bumpScale: 0.0022,
    roughnessMap: sleeveTex.roughnessMap,
    roughness: 0.86,
    metalness: 0.06,
  }), 'rider-arms-sunset-rim-jersey-v1'));

  const darkFabricMat = trackMat(applySunsetRimLight(new THREE.MeshStandardMaterial({
    color: 0x2d333f,
    roughness: 0.84,
    metalness: 0.04,
  }), 'rider-arms-sunset-rim-darkfabric-v1'));

  const carbonShellMat = trackMat(applySunsetRimLight(new THREE.MeshPhysicalMaterial({
    color: 0x323846,
    map: carbonTex.map,
    bumpMap: carbonTex.bumpMap,
    bumpScale: 0.0018,
    roughnessMap: carbonTex.roughnessMap,
    roughness: 0.28,
    metalness: 0.22,
    clearcoat: 0.88,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.15,
  }), 'rider-arms-sunset-rim-carbon-v1'));

  const tprBumperMat = trackMat(applySunsetRimLight(new THREE.MeshStandardMaterial({
    color: 0x2e3542,
    roughness: 0.54,
    metalness: 0.10,
  }), 'rider-arms-sunset-rim-tpr-v1'));

  const neopreneMat = trackMat(applySunsetRimLight(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: neoTex.map,
    bumpMap: neoTex.bumpMap,
    bumpScale: 0.0025,
    roughness: 0.82,
    metalness: 0.04,
  }), 'rider-arms-sunset-rim-neoprene-v1'));

  const velcroStrapMat = trackMat(applySunsetRimLight(new THREE.MeshStandardMaterial({
    color: 0x2c323e,
    roughness: 0.86,
    metalness: 0.05,
  }), 'rider-arms-sunset-rim-velcro-v1'));

  const titaniumAccentMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xaab4c4,
    roughness: 0.36,
    metalness: 0.72,
  }));

  const roseAccentMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xff4d8d,
    emissive: 0xff4d8d,
    emissiveIntensity: 0.16,
    roughness: 0.38,
    metalness: 0.18,
  }));

  const ventRecessMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x07080b,
    roughness: 0.95,
    metalness: 0.0,
  }));

  const gloveBackMat = trackMat(applySunsetRimLight(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: gloveTex.map,
    bumpMap: gloveTex.bumpMap,
    bumpScale: 0.0018,
    roughness: 0.78,
    metalness: 0.08,
  }), 'rider-arms-sunset-rim-gloveback-v1'));

  const glovePalmMat = trackMat(applySunsetRimLight(new THREE.MeshStandardMaterial({
    color: 0x2d333f,
    roughness: 0.88,
    metalness: 0.02,
  }), 'rider-arms-sunset-rim-glovepalm-v1'));

  const gloveKnuckleTprMat = trackMat(applySunsetRimLight(new THREE.MeshStandardMaterial({
    color: 0x303644,
    roughness: 0.38,
    metalness: 0.18,
    envMapIntensity: 1.12,
  }), 'rider-arms-sunset-rim-gloveknuckle-v1'));

  const siliconeTipMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x2e3542,
    roughness: 0.25,
    metalness: 0.08,
  }));

  const siliconeRoseTipMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xd93874,
    roughness: 0.32,
    metalness: 0.1,
  }));

  // --- Exact Interface Anchors ---
  const armConfigs = [
    {
      side: +1, // Left (+X)
      shoulder: rel(0.194, 1.304, -0.010),
      elbow: rel(0.405, 1.155, 0.065),
      hand: rel(0.335, 1.045, 0.268),
    },
    {
      side: -1, // Right (-X)
      shoulder: rel(-0.194, 1.304, -0.010),
      elbow: rel(-0.405, 1.155, 0.065),
      hand: rel(-0.335, 1.045, 0.268),
    },
  ];

  const armsGroup = new THREE.Group();
  armsGroup.name = 'RiderArmsGroup';
  const armRigs = [];

  const upAxis = new THREE.Vector3(0, 1, 0);
  const shoulderJointGeo = trackGeo(new THREE.SphereGeometry(0.052, 16, 12));
  const elbowJointGeo = trackGeo(new THREE.SphereGeometry(0.039, 14, 12));

  for (const arm of armConfigs) {
    const s = arm.side; // +1 Left, -1 Right
    const upperArmLen = arm.shoulder.distanceTo(arm.elbow);
    const forearmLen = arm.elbow.distanceTo(arm.hand);

    // =========================================================================
    // 1. SHOULDER JOINT BASE + SCULPTED UPPER ARM SLEEVE
    // =========================================================================
    const shoulderJointSphere = new THREE.Mesh(shoulderJointGeo, darkFabricMat);
    shoulderJointSphere.name = s > 0 ? 'RiderShoulderJointL' : 'RiderShoulderJointR';
    shoulderJointSphere.position.copy(arm.shoulder);
    shoulderJointSphere.castShadow = true;
    shoulderJointSphere.receiveShadow = true;
    armsGroup.add(shoulderJointSphere);

    const upperArmGroup = new THREE.Group();
    upperArmGroup.name = s > 0 ? 'RiderUpperArmL' : 'RiderUpperArmR';
    upperArmGroup.position.copy(arm.shoulder);
    const initUpperDir = new THREE.Vector3().subVectors(arm.elbow, arm.shoulder).normalize();
    upperArmGroup.quaternion.setFromUnitVectors(upAxis, initUpperDir);

    // Anatomical deltoid -> bicep -> tricep -> elbow crook sleeve
    const upperSleeveGeo = trackGeo(createSculptedSleeveGeometry(THREE, upperArmLen, 24, 24, (t) => {
      // Smooth anatomical muscle taper
      let rx = 0.056 * (1 - t) + 0.041 * t;
      let rz = 0.055 * (1 - t) + 0.040 * t;

      // Deltoid cap swell (t ~ 0.0..0.24)
      const deltoid = Math.exp(-Math.pow((t - 0.12) / 0.16, 2));
      rx += 0.008 * deltoid;
      rz += 0.007 * deltoid;

      // Bicep / tricep fullness (t ~ 0.35..0.68)
      const bicep = Math.exp(-Math.pow((t - 0.48) / 0.22, 2));
      rx += 0.005 * bicep;
      rz += 0.007 * bicep;

      // Natural jersey fabric crease rings approaching elbow crook
      const creaseZone = Math.max(0, (t - 0.72) / 0.28);
      const ripple = Math.sin(t * Math.PI * 16) * 0.0020 * creaseZone;
      rx += ripple;
      rz += ripple * 1.15;

      // Slight lateral curvature following arm contour
      const ox = s * Math.sin(t * Math.PI) * 0.003;
      const oz = Math.sin(t * Math.PI) * 0.004;
      return { rx, rz, ox, oz };
    }));

    const upperSleeve = new THREE.Mesh(upperSleeveGeo, jerseyMat);
    upperSleeve.castShadow = true;
    upperSleeve.receiveShadow = true;
    upperArmGroup.add(upperSleeve);

    // Sculpted deltoid shoulder cap blending cleanly into RiderTorsoModule
    const invUpperQuat = upperArmGroup.quaternion.clone().invert();
    const shoulderCapGroup = new THREE.Group();
    shoulderCapGroup.name = s > 0 ? 'RiderShoulderCapL' : 'RiderShoulderCapR';
    shoulderCapGroup.quaternion.copy(invUpperQuat);

    const deltoidCapGeo = trackGeo(new THREE.SphereGeometry(0.061, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.62));
    deltoidCapGeo.scale(1.06, 0.96, 1.04);
    const deltoidCap = new THREE.Mesh(deltoidCapGeo, jerseyMat);
    deltoidCap.rotation.z = -s * 0.44;
    deltoidCap.position.set(-s * 0.004, 0.008, 0.0);
    deltoidCap.castShadow = true;
    deltoidCap.receiveShadow = true;
    shoulderCapGroup.add(deltoidCap);

    // Brushed titanium + rose piping band along outer deltoid contour
    const pipingGeo = trackGeo(new THREE.TorusGeometry(0.056, 0.0035, 6, 14, Math.PI * 0.85));
    const pipingTi = new THREE.Mesh(pipingGeo, titaniumAccentMat);
    pipingTi.position.set(s * 0.010, 0.022, 0.0);
    pipingTi.rotation.set(Math.PI * 0.5, s * 0.35, -Math.PI * 0.42);
    shoulderCapGroup.add(pipingTi);

    const pipingRoseGeo = trackGeo(new THREE.TorusGeometry(0.057, 0.0024, 6, 12, Math.PI * 0.68));
    const pipingRose = new THREE.Mesh(pipingRoseGeo, roseAccentMat);
    pipingRose.position.set(s * 0.015, 0.012, 0.0);
    pipingRose.rotation.set(Math.PI * 0.5, s * 0.38, -Math.PI * 0.34);
    shoulderCapGroup.add(pipingRose);

    upperArmGroup.add(shoulderCapGroup);

    // Raised inner flatlock seam accent strip
    const upperSeamGeo = trackGeo(new THREE.BoxGeometry(0.004, upperArmLen * 0.82, 0.003));
    const upperSeam = new THREE.Mesh(upperSeamGeo, darkFabricMat);
    upperSeam.position.set(-s * 0.044, upperArmLen * 0.48, 0.0);
    upperArmGroup.add(upperSeam);

    armsGroup.add(upperArmGroup);

    // =========================================================================
    // 2. PRO ARTICULATED CARBON / D3O ELBOW GUARD
    // =========================================================================
    const elbowGroup = new THREE.Group();
    elbowGroup.name = s > 0 ? 'RiderElbowL' : 'RiderElbowR';
    elbowGroup.position.copy(arm.elbow);

    // Base flexible joint sphere preventing any seam gap
    const elbowJointSphere = new THREE.Mesh(elbowJointGeo, darkFabricMat);
    elbowJointSphere.castShadow = true;
    elbowJointSphere.receiveShadow = true;
    elbowGroup.add(elbowJointSphere);

    // Align elbow guard assembly to outer-rear bisector direction
    const foreDir = new THREE.Vector3().subVectors(arm.hand, arm.elbow).normalize();
    const bisectorAxis = new THREE.Vector3().addVectors(initUpperDir, foreDir).normalize();
    const guardOrientGroup = new THREE.Group();
    guardOrientGroup.quaternion.setFromUnitVectors(upAxis, bisectorAxis);

    // 2a. Breathable perforated neoprene base sleeve peeking above & below shell
    const neoSleeveGeo = trackGeo(createSculptedSleeveGeometry(THREE, 0.146, 22, 10, (t) => {
      const flare = Math.sin(t * Math.PI) * 0.005;
      return { rx: 0.043 + flare, rz: 0.044 + flare };
    }));
    neoSleeveGeo.translate(0, -0.073, 0);
    const neoSleeve = new THREE.Mesh(neoSleeveGeo, neopreneMat);
    neoSleeve.castShadow = true;
    neoSleeve.receiveShadow = true;
    guardOrientGroup.add(neoSleeve);

    // Rotate outer skid plate to face outward & slightly backward (-Z, ±X)
    const skidMount = new THREE.Group();
    skidMount.rotation.y = Math.PI + s * 0.62;

    // 2b. Dark ribbed TPR impact bumper surround
    const bumperGeo = trackGeo(createCurvedArmorShellGeometry(THREE, {
      width: 0.098,
      height: 0.118,
      arcAngle: 1.78,
      radius: 0.050,
      thickness: 0.009,
      segU: 16,
      segV: 14,
      ridgeAmp: 0.002,
    }));
    const bumperMesh = new THREE.Mesh(bumperGeo, tprBumperMat);
    bumperMesh.position.set(0, 0, 0.014);
    bumperMesh.castShadow = true;
    bumperMesh.receiveShadow = true;
    skidMount.add(bumperMesh);

    // Horizontal TPR flex ribs on upper/lower flanks
    for (const ry of [-0.046, -0.036, 0.036, 0.046]) {
      const ribGeo = trackGeo(new THREE.TorusGeometry(0.049, 0.0028, 5, 10, 1.32));
      const rib = new THREE.Mesh(ribGeo, tprBumperMat);
      rib.position.set(0, ry, 0.006);
      rib.rotation.x = Math.PI * 0.5;
      rib.rotation.z = Math.PI * 0.5 - 0.66;
      skidMount.add(rib);
    }

    // 2c. Ergonomic curved Carbon-Weave Hard-Shell Skid Plate
    const carbonShellGeo = trackGeo(createCurvedArmorShellGeometry(THREE, {
      width: 0.082,
      height: 0.096,
      arcAngle: 1.54,
      radius: 0.055,
      thickness: 0.007,
      segU: 18,
      segV: 16,
      ridgeAmp: 0.0052,
    }));
    const carbonShell = new THREE.Mesh(carbonShellGeo, carbonShellMat);
    carbonShell.position.set(0, 0, 0.022);
    carbonShell.castShadow = true;
    carbonShell.receiveShadow = true;
    skidMount.add(carbonShell);

    // 4 recessed ventilation channels across the carbon skid plate
    const ventGeo = trackGeo(new THREE.BoxGeometry(0.016, 0.0055, 0.006));
    const ventCoords = [
      [-0.018, 0.021],
      [0.018, 0.021],
      [-0.018, -0.021],
      [0.018, -0.021],
    ];
    for (const [vx, vy] of ventCoords) {
      const vent = new THREE.Mesh(ventGeo, ventRecessMat);
      vent.position.set(vx, vy, 0.049);
      vent.rotation.y = vx * 10.5;
      vent.rotation.x = -vy * 4.5;
      skidMount.add(vent);
    }

    // Electric-rose #ff4d8d micro-accent trim strips on upper/lower carbon bevels
    const trimGeo = trackGeo(new THREE.BoxGeometry(0.044, 0.0038, 0.0045));
    const upperTrim = new THREE.Mesh(trimGeo, roseAccentMat);
    upperTrim.position.set(0, 0.036, 0.048);
    skidMount.add(upperTrim);

    const lowerTrim = new THREE.Mesh(trimGeo, roseAccentMat);
    lowerTrim.position.set(0, -0.036, 0.048);
    skidMount.add(lowerTrim);

    // Side micro titanium bolt caps / pivot dots
    const boltGeo = trackGeo(new THREE.CylinderGeometry(0.0032, 0.0032, 0.004, 8));
    boltGeo.rotateX(Math.PI * 0.5);
    for (const bx of [-0.032, 0.032]) {
      const bolt = new THREE.Mesh(boltGeo, titaniumAccentMat);
      bolt.position.set(bx, 0, 0.041);
      bolt.rotation.y = bx * 14;
      skidMount.add(bolt);
    }

    guardOrientGroup.add(skidMount);

    // 2d. Dual Upper & Lower Elastic Velcro Cinch Straps + Molded Rubber Pull-Tabs
    for (const sy of [0.056, -0.056]) {
      const strapR = sy > 0 ? 0.047 : 0.044;
      const strapGeo = trackGeo(new THREE.CylinderGeometry(strapR, strapR, 0.017, 16, 1, true));
      const strap = new THREE.Mesh(strapGeo, velcroStrapMat);
      strap.position.y = sy;
      strap.castShadow = true;
      guardOrientGroup.add(strap);

      // Outer thickened Velcro overlap band
      const overlapGeo = trackGeo(new THREE.BoxGeometry(0.010, 0.018, 0.036));
      const overlap = new THREE.Mesh(overlapGeo, tprBumperMat);
      overlap.position.set(s * (strapR + 0.002), sy, 0.004);
      overlap.rotation.y = s * 0.22;
      guardOrientGroup.add(overlap);

      // Molded rubber pull-tab with electric-rose tip
      const tabGeo = trackGeo(new THREE.BoxGeometry(0.005, 0.013, 0.015));
      const tab = new THREE.Mesh(tabGeo, roseAccentMat);
      tab.position.set(s * (strapR + 0.006), sy, -0.014);
      tab.rotation.y = s * 0.35;
      guardOrientGroup.add(tab);
    }

    elbowGroup.add(guardOrientGroup);
    armsGroup.add(elbowGroup);

    // =========================================================================
    // 3. TAPERED MUSCULAR FOREARM SLEEVE
    // =========================================================================
    const forearmGroup = new THREE.Group();
    forearmGroup.name = s > 0 ? 'RiderForearmL' : 'RiderForearmR';
    forearmGroup.position.copy(arm.elbow);
    forearmGroup.quaternion.setFromUnitVectors(upAxis, foreDir);

    const forearmSleeveGeo = trackGeo(createSculptedSleeveGeometry(THREE, forearmLen, 24, 24, (t) => {
      // Brachioradialis muscle swell near t=0.22..0.38, tapering cleanly to fitted wrist cuff
      let rx = 0.041 * (1 - t) + 0.0265 * t;
      let rz = 0.042 * (1 - t) + 0.0255 * t;

      const muscle = Math.exp(-Math.pow((t - 0.26) / 0.18, 2));
      rx += 0.0055 * muscle;
      rz += 0.0065 * muscle;

      // Soft fabric crease rings near elbow crook (t ~ 0.0..0.18) and wrist cuff (t ~ 0.88..0.98)
      const elbowCrease = Math.max(0, 1 - t / 0.20);
      const wristCrease = Math.max(0, (t - 0.85) / 0.15);
      const ripple = Math.sin(t * Math.PI * 18) * 0.0016 * (elbowCrease + wristCrease * 0.7);
      rx += ripple;
      rz += ripple;

      return { rx, rz, ox: s * Math.sin(t * Math.PI) * 0.002, oz: 0 };
    }));

    const forearmSleeve = new THREE.Mesh(forearmSleeveGeo, jerseyMat);
    forearmSleeve.castShadow = true;
    forearmSleeve.receiveShadow = true;
    forearmGroup.add(forearmSleeve);

    // Fitted athletic jersey cuff ring meeting glove wrist
    const cuffGeo = trackGeo(new THREE.TorusGeometry(0.0265, 0.0038, 6, 14));
    cuffGeo.rotateX(Math.PI * 0.5);
    const cuff = new THREE.Mesh(cuffGeo, darkFabricMat);
    cuff.position.y = forearmLen * 0.94;
    forearmGroup.add(cuff);

    const cuffRoseGeo = trackGeo(new THREE.TorusGeometry(0.0275, 0.0018, 6, 12, Math.PI * 1.1));
    cuffRoseGeo.rotateX(Math.PI * 0.5);
    const cuffRose = new THREE.Mesh(cuffRoseGeo, roseAccentMat);
    cuffRose.position.y = forearmLen * 0.915;
    cuffRose.rotation.y = s > 0 ? 0.3 : Math.PI - 0.3;
    forearmGroup.add(cuffRose);

    armsGroup.add(forearmGroup);

    // =========================================================================
    // 4. HYPER-DETAILED PRO MTB GLOVE — 1-FINGER BRAKING GRIP
    //    Local origin (0,0,0) = handlebar lock-on grip center (radius 0.016m)
    //    Bar axis = X, forward = +Z, up = +Y. Inboard = -s, Outboard = +s.
    // =========================================================================
    const handGroup = new THREE.Group();
    handGroup.name = s > 0 ? 'RiderHandL' : 'RiderHandR';
    handGroup.position.copy(arm.hand);

    // Vector pointing back toward forearm wrist from hand center (for seamless cuff alignment)
    const toElbowDir = new THREE.Vector3().subVectors(arm.elbow, arm.hand).normalize();

    // 4a. Neoprene Wrist Cuff & Angled Velcro Closure Strap
    const wristGroup = new THREE.Group();
    wristGroup.position.copy(toElbowDir).multiplyScalar(0.056);
    wristGroup.quaternion.setFromUnitVectors(upAxis, toElbowDir);

    const wristCuffGeo = trackGeo(new THREE.CylinderGeometry(0.0275, 0.032, 0.044, 14));
    const wristCuff = new THREE.Mesh(wristCuffGeo, neopreneMat);
    wristCuff.scale.set(1.12, 1.0, 0.86);
    wristCuff.castShadow = true;
    wristCuff.receiveShadow = true;
    wristGroup.add(wristCuff);

    const wristStrapGeo = trackGeo(new THREE.CylinderGeometry(0.0305, 0.0315, 0.016, 14));
    const wristStrap = new THREE.Mesh(wristStrapGeo, velcroStrapMat);
    wristStrap.scale.set(1.14, 1.0, 0.88);
    wristStrap.position.y = 0.008;
    wristStrap.rotation.z = s * 0.14;
    wristGroup.add(wristStrap);

    const wristTabGeo = trackGeo(new THREE.BoxGeometry(0.018, 0.012, 0.008));
    const wristTab = new THREE.Mesh(wristTabGeo, roseAccentMat);
    wristTab.position.set(s * 0.024, 0.010, -0.020);
    wristTab.rotation.y = s * 0.35;
    wristGroup.add(wristTab);

    handGroup.add(wristGroup);

    // 4b. Sculpted Palm & Backhand Shell hugging the 0.016m lock-on grip
    const gripShellGroup = new THREE.Group();

    // Dorsal backhand shell
    const backhandGeo = trackGeo(new THREE.BoxGeometry(0.078, 0.026, 0.068, 4, 2, 4));
    // Softly round dorsal vertices for an organic anatomical backhand contour
    const bhPos = backhandGeo.attributes.position;
    for (let i = 0; i < bhPos.count; i++) {
      let x = bhPos.getX(i);
      let y = bhPos.getY(i);
      let z = bhPos.getZ(i);
      const nx = x / 0.039;
      const nz = z / 0.034;
      const dome = Math.max(0, 1 - 0.25 * (nx * nx + nz * nz));
      if (y > 0) y += 0.008 * dome;
      // Slightly narrower toward wrist (-Z)
      if (z < 0) x *= 0.84;
      bhPos.setXYZ(i, x, y, z);
    }
    backhandGeo.computeVertexNormals();

    const backhand = new THREE.Mesh(backhandGeo, gloveBackMat);
    backhand.position.set(0, 0.020, -0.018);
    backhand.rotation.x = 0.24;
    backhand.castShadow = true;
    backhand.receiveShadow = true;
    gripShellGroup.add(backhand);

    // Suede/synthetic palm cradle hugging the top-rear curve of the 0.016m bar grip
    const palmArcGeo = trackGeo(new THREE.CylinderGeometry(0.0225, 0.0225, 0.076, 12, 1, false, Math.PI * 0.55, Math.PI * 1.15));
    palmArcGeo.rotateZ(Math.PI * 0.5);
    const palmArc = new THREE.Mesh(palmArcGeo, glovePalmMat);
    palmArc.castShadow = true;
    palmArc.receiveShadow = true;
    gripShellGroup.add(palmArc);

    // Thenar / thumb-web palm bridge pad
    const webPadGeo = trackGeo(new THREE.SphereGeometry(0.021, 10, 8));
    webPadGeo.scale(1.15, 0.72, 1.25);
    const webPad = new THREE.Mesh(webPadGeo, glovePalmMat);
    webPad.position.set(-s * 0.028, 0.002, -0.016);
    gripShellGroup.add(webPad);

    // 4c. 3D Molded TPR Rubber Knuckle-Armor Ribs (4 distinct sculpted ribs)
    const knucklePositionsX = [-0.026, -0.009, 0.009, 0.026];
    const knuckleHeights = [0.0095, 0.0108, 0.0102, 0.0085];
    for (let k = 0; k < 4; k++) {
      const kx = s * knucklePositionsX[k];
      const kh = knuckleHeights[k];
      const ribGeo = trackGeo(new THREE.BoxGeometry(0.0135, kh, 0.022));
      const rib = new THREE.Mesh(ribGeo, gloveKnuckleTprMat);
      rib.position.set(kx, 0.0285 - Math.abs(k - 1.5) * 0.0012, 0.007);
      rib.rotation.x = 0.28;
      rib.castShadow = true;
      gripShellGroup.add(rib);

      // Contrast electric-rose micro-accent dash on middle two knuckle guards
      if (k === 1 || k === 2) {
        const dashGeo = trackGeo(new THREE.BoxGeometry(0.009, 0.0024, 0.0045));
        const dash = new THREE.Mesh(dashGeo, roseAccentMat);
        dash.position.set(kx, 0.0342, 0.011);
        dash.rotation.x = 0.28;
        gripShellGroup.add(dash);
      }
    }

    // Secondary dorsal flex bumper rib behind knuckles
    const dorsalRibGeo = trackGeo(new THREE.BoxGeometry(0.062, 0.0055, 0.008));
    const dorsalRib = new THREE.Mesh(dorsalRibGeo, tprBumperMat);
    dorsalRib.position.set(0, 0.034, -0.020);
    dorsalRib.rotation.x = 0.18;
    gripShellGroup.add(dorsalRib);

    // 4d. Articulated 5-Finger Sculpt (Authentic World Cup 1-Finger Braking!)
    const gripClearR = 0.0228; // bar grip radius (0.016) + glove leather thickness (~0.0068)

    // THUMB (inboard -s): 2 articulated phalanges wrapped firmly UNDER the lock-on grip
    const thumbPoints = [
      new THREE.Vector3(-s * 0.037, -0.006, -0.014),
      new THREE.Vector3(-s * 0.034, -0.022, 0.002),
      new THREE.Vector3(-s * 0.021, -0.021, 0.017),
    ];
    const thumb = createArticulatedFinger(
      THREE,
      thumbPoints,
      [0.0102, 0.0092, 0.0082],
      glovePalmMat,
      gloveKnuckleTprMat,
      siliconeTipMat,
      geometries
    );
    thumb.name = s > 0 ? 'ThumbL' : 'ThumbR';
    gripShellGroup.add(thumb);

    // INDEX FINGER (inboard -s): EXTENDED FORWARD onto the hydraulic brake lever!
    const indexPoints = [
      new THREE.Vector3(-s * 0.027, 0.018, 0.016),
      new THREE.Vector3(-s * 0.033, 0.015, 0.045),
      new THREE.Vector3(-s * 0.041, 0.008, 0.068),
      new THREE.Vector3(-s * 0.047, -0.004, 0.081),
    ];
    const indexFinger = createArticulatedFinger(
      THREE,
      indexPoints,
      [0.0084, 0.0076, 0.0068, 0.0062],
      gloveBackMat,
      gloveKnuckleTprMat,
      siliconeRoseTipMat, // signature pink silicone brake-lever grip tip
      geometries
    );
    indexFinger.name = s > 0 ? 'IndexBrakeFingerL' : 'IndexBrakeFingerR';
    gripShellGroup.add(indexFinger);

    // MIDDLE, RING & PINKY FINGERS: curled snugly around the 0.016m lock-on grip
    const curledFingerSpecs = [
      { name: 'MiddleFinger', xOff: -0.008, scale: 1.00, rBase: 0.0085 },
      { name: 'RingFinger',   xOff:  0.011, scale: 0.94, rBase: 0.0080 },
      { name: 'PinkyFinger',  xOff:  0.029, scale: 0.84, rBase: 0.0070 },
    ];

    for (const f of curledFingerSpecs) {
      const fx = s * f.xOff;
      const rArc = gripClearR + (1 - f.scale) * 0.0012;
      const pts = [
        new THREE.Vector3(fx, 0.019, 0.014),
        new THREE.Vector3(fx, 0.010, rArc + 0.003),
        new THREE.Vector3(fx, -0.014, rArc - 0.001),
        new THREE.Vector3(fx, -0.024, 0.003),
      ];
      const radii = [
        f.rBase,
        f.rBase * 0.90,
        f.rBase * 0.80,
        f.rBase * 0.72,
      ];
      const finger = createArticulatedFinger(
        THREE,
        pts,
        radii,
        gloveBackMat,
        gloveKnuckleTprMat,
        siliconeTipMat,
        geometries
      );
      finger.name = `${f.name}${s > 0 ? 'L' : 'R'}`;
      gripShellGroup.add(finger);
    }

    handGroup.add(gripShellGroup);
    armsGroup.add(handGroup);

    // Merge static leaf meshes inside each articulated limb group (keeping animated bone refs separate)
    const knownGeos = new Set(geometries);
    for (const limbGroup of [upperArmGroup, elbowGroup, forearmGroup, handGroup]) {
      const res = mergeStaticMeshesInGroup(limbGroup, { recursive: true });
      if (res.mergedMeshes > 0) {
        limbGroup.traverse((obj) => {
          if (obj.isMesh && obj.geometry && !knownGeos.has(obj.geometry)) {
            trackGeo(obj.geometry);
            knownGeos.add(obj.geometry);
          }
        });
      }
    }

    // Push IK rig matching DownhillBikeAssembly.js + RiderArmsModule export contract
    armRigs.push({
      side: s,
      shoulderPos: arm.shoulder.clone(),
      baseShoulder: arm.shoulder.clone(),
      baseElbow: arm.elbow.clone(),
      baseHand: arm.hand.clone(),
      upperArmLen,
      forearmLen,
      upperArmGroup,
      elbowGroup,
      forearmGroup,
      handGroup,
    });
  }

  function dispose() {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
  }

  return {
    armsGroup,
    armRigs,
    dispose,
  };
}
