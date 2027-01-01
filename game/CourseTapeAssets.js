/**
 * APEX DH-29 // ROSELINE STAGE v4.1
 * Detailed UCI World Cup DH Race Pole & Vinyl Course Tape Assets.
 *
 * Self-contained ES module with ZERO bare 'three' imports.
 * Pass the Three.js namespace object to `createCourseTapeAssets(THREE)`.
 */

const POLE_COLORS = Object.freeze({
  steel: 0x3a404a,
  steelTip: 0x2c313a,
  rubber: 0x181a20,
  shaft: 0x232630,
  reflectiveBand: 0xf0f2f7,
  cyberRose: 0xff3d9a,
  cyberRoseDark: 0xc92574,
  safetyCap: 0x1c1e26,
});

function srgbChannelToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexToLinearRgb(THREE, hex) {
  if (THREE && typeof THREE.Color === 'function') {
    const col = new THREE.Color(hex);
    if (typeof col.r === 'number' && typeof col.g === 'number' && typeof col.b === 'number') {
      return [col.r, col.g, col.b];
    }
  }
  const r = ((hex >> 16) & 0xff) / 255;
  const g = ((hex >> 8) & 0xff) / 255;
  const b = (hex & 0xff) / 255;
  return [srgbChannelToLinear(r), srgbChannelToLinear(g), srgbChannelToLinear(b)];
}

/**
 * Computes interpolated fiberglass shaft radius for a given height y in [0.04, 1.00].
 */
function shaftRadiusAt(y) {
  const t = Math.max(0, Math.min(1, (y - 0.04) / (1.0 - 0.04)));
  return 0.02 + (0.014 - 0.02) * t;
}

/**
 * Lightweight pure-JS non-indexed BufferGeometry builder with position, normal, and color attributes.
 * Guarantees outward-facing smooth normals and zero external Three.js addon dependencies.
 */
function createMergedMeshBuilder(THREE) {
  const positions = [];
  const normals = [];
  const colors = [];

  function pushVertex(px, py, pz, nx, ny, nz, rgb) {
    const len = Math.hypot(nx, ny, nz);
    const inv = len > 1e-8 ? 1 / len : 1;
    positions.push(px, py, pz);
    normals.push(len > 1e-8 ? nx * inv : 0, len > 1e-8 ? ny * inv : 1, len > 1e-8 ? nz * inv : 0);
    colors.push(rgb[0], rgb[1], rgb[2]);
  }

  function pushTri(a, b, c) {
    pushVertex(a.px, a.py, a.pz, a.nx, a.ny, a.nz, a.rgb);
    pushVertex(b.px, b.py, b.pz, b.nx, b.ny, b.nz, b.rgb);
    pushVertex(c.px, c.py, c.pz, c.nx, c.ny, c.nz, c.rgb);
  }

  /**
   * Adds a closed-around-Y lathe section from an ordered array of profile rings:
   * Each ring: { r, y, hex? }. Color can be fixed per band via defaultHex or per ring.
   * Winding is counter-clockwise when viewed from outside.
   */
  function addLatheBand(profile, radialSegments, defaultHex, options = {}) {
    const smoothVertical = options.smoothVertical !== false;
    const closeBottom = Boolean(options.closeBottom);
    const closeTop = Boolean(options.closeTop);

    // Precompute 2D profile normals (dr, dy) -> outward (dy, -dr)
    const ringNormals = profile.map((pt, i) => {
      let dr = 0;
      let dy = 0;
      if (smoothVertical && i > 0 && i < profile.length - 1) {
        dr = profile[i + 1].r - profile[i - 1].r;
        dy = profile[i + 1].y - profile[i - 1].y;
      } else if (i < profile.length - 1) {
        dr = profile[i + 1].r - pt.r;
        dy = profile[i + 1].y - pt.y;
      } else if (i > 0) {
        dr = pt.r - profile[i - 1].r;
        dy = pt.y - profile[i - 1].y;
      }
      const len = Math.hypot(dy, -dr);
      if (len < 1e-8) {
        return { nr: 0, ny: pt.y >= 0 ? 1 : -1 };
      }
      return { nr: dy / len, ny: -dr / len };
    });

    const ringRgbs = profile.map((pt) => hexToLinearRgb(THREE, pt.hex !== undefined ? pt.hex : defaultHex));

    for (let i = 0; i < profile.length - 1; i++) {
      const p0 = profile[i];
      const p1 = profile[i + 1];
      const n0 = ringNormals[i];
      const n1 = ringNormals[i + 1];
      const c0 = ringRgbs[i];
      const c1 = ringRgbs[i + 1];

      for (let s = 0; s < radialSegments; s++) {
        const a0 = (s / radialSegments) * Math.PI * 2;
        const a1 = ((s + 1) / radialSegments) * Math.PI * 2;
        const cos0 = Math.cos(a0);
        const sin0 = Math.sin(a0);
        const cos1 = Math.cos(a1);
        const sin1 = Math.sin(a1);

        const v00 = {
          px: p0.r * cos0,
          py: p0.y,
          pz: p0.r * sin0,
          nx: n0.nr * cos0,
          ny: n0.ny,
          nz: n0.nr * sin0,
          rgb: c0,
        };
        const v10 = {
          px: p0.r * cos1,
          py: p0.y,
          pz: p0.r * sin1,
          nx: n0.nr * cos1,
          ny: n0.ny,
          nz: n0.nr * sin1,
          rgb: c0,
        };
        const v01 = {
          px: p1.r * cos0,
          py: p1.y,
          pz: p1.r * sin0,
          nx: n1.nr * cos0,
          ny: n1.ny,
          nz: n1.nr * sin0,
          rgb: c1,
        };
        const v11 = {
          px: p1.r * cos1,
          py: p1.y,
          pz: p1.r * sin1,
          nx: n1.nr * cos1,
          ny: n1.ny,
          nz: n1.nr * sin1,
          rgb: c1,
        };

        // Outward winding for increasing y (angle from +X toward +Z is clockwise from +Y)
        pushTri(v00, v01, v11);
        pushTri(v00, v11, v10);
      }
    }

    if (closeBottom && profile[0].r > 1e-5) {
      const p0 = profile[0];
      const rgb = ringRgbs[0];
      const center = { px: 0, py: p0.y, pz: 0, nx: 0, ny: -1, nz: 0, rgb };
      for (let s = 0; s < radialSegments; s++) {
        const a0 = (s / radialSegments) * Math.PI * 2;
        const a1 = ((s + 1) / radialSegments) * Math.PI * 2;
        const va = { px: p0.r * Math.cos(a0), py: p0.y, pz: p0.r * Math.sin(a0), nx: 0, ny: -1, nz: 0, rgb };
        const vb = { px: p0.r * Math.cos(a1), py: p0.y, pz: p0.r * Math.sin(a1), nx: 0, ny: -1, nz: 0, rgb };
        pushTri(center, va, vb);
      }
    }

    if (closeTop && profile[profile.length - 1].r > 1e-5) {
      const pt = profile[profile.length - 1];
      const rgb = ringRgbs[ringRgbs.length - 1];
      const center = { px: 0, py: pt.y, pz: 0, nx: 0, ny: 1, nz: 0, rgb };
      for (let s = 0; s < radialSegments; s++) {
        const a0 = (s / radialSegments) * Math.PI * 2;
        const a1 = ((s + 1) / radialSegments) * Math.PI * 2;
        const va = { px: pt.r * Math.cos(a0), py: pt.y, pz: pt.r * Math.sin(a0), nx: 0, ny: 1, nz: 0, rgb };
        const vb = { px: pt.r * Math.cos(a1), py: pt.y, pz: pt.r * Math.sin(a1), nx: 0, ny: 1, nz: 0, rgb };
        pushTri(center, vb, va);
      }
    }
  }

  /**
   * Adds a sleek rounded tubular hook / eyelet arc from a centerline array of { x, y, z, r }.
   */
  function addTubeChain(points, radialSegments, hex, capEnds = true) {
    const rgb = hexToLinearRgb(THREE, hex);
    const frames = [];

    for (let i = 0; i < points.length; i++) {
      const prev = points[Math.max(0, i - 1)];
      const next = points[Math.min(points.length - 1, i + 1)];
      let tx = next.x - prev.x;
      let ty = next.y - prev.y;
      let tz = next.z - prev.z;
      const tLen = Math.hypot(tx, ty, tz) || 1;
      tx /= tLen;
      ty /= tLen;
      tz /= tLen;

      // Pick reference axis not parallel to tangent
      const refX = Math.abs(tz) < 0.85 ? 0 : 0;
      const refY = Math.abs(tz) < 0.85 ? 0 : 1;
      const refZ = Math.abs(tz) < 0.85 ? 1 : 0;

      // binormal = normalize(tangent x ref)
      let bx = ty * refZ - tz * refY;
      let by = tz * refX - tx * refZ;
      let bz = tx * refY - ty * refX;
      const bLen = Math.hypot(bx, by, bz) || 1;
      bx /= bLen;
      by /= bLen;
      bz /= bLen;

      // normal = binormal x tangent
      const nx = by * tz - bz * ty;
      const ny = bz * tx - bx * tz;
      const nz = bx * ty - by * tx;

      frames.push({ p: points[i], tx, ty, tz, nx, ny, nz, bx, by, bz });
    }

    for (let i = 0; i < frames.length - 1; i++) {
      const f0 = frames[i];
      const f1 = frames[i + 1];

      for (let s = 0; s < radialSegments; s++) {
        const a0 = (s / radialSegments) * Math.PI * 2;
        const a1 = ((s + 1) / radialSegments) * Math.PI * 2;
        const c0 = Math.cos(a0);
        const s0 = Math.sin(a0);
        const c1 = Math.cos(a1);
        const s1 = Math.sin(a1);

        const n00x = f0.nx * c0 + f0.bx * s0;
        const n00y = f0.ny * c0 + f0.by * s0;
        const n00z = f0.nz * c0 + f0.bz * s0;

        const n10x = f0.nx * c1 + f0.bx * s1;
        const n10y = f0.ny * c1 + f0.by * s1;
        const n10z = f0.nz * c1 + f0.bz * s1;

        const n01x = f1.nx * c0 + f1.bx * s0;
        const n01y = f1.ny * c0 + f1.by * s0;
        const n01z = f1.nz * c0 + f1.bz * s0;

        const n11x = f1.nx * c1 + f1.bx * s1;
        const n11y = f1.ny * c1 + f1.by * s1;
        const n11z = f1.nz * c1 + f1.bz * s1;

        const v00 = {
          px: f0.p.x + n00x * f0.p.r,
          py: f0.p.y + n00y * f0.p.r,
          pz: f0.p.z + n00z * f0.p.r,
          nx: n00x,
          ny: n00y,
          nz: n00z,
          rgb,
        };
        const v10 = {
          px: f0.p.x + n10x * f0.p.r,
          py: f0.p.y + n10y * f0.p.r,
          pz: f0.p.z + n10z * f0.p.r,
          nx: n10x,
          ny: n10y,
          nz: n10z,
          rgb,
        };
        const v01 = {
          px: f1.p.x + n01x * f1.p.r,
          py: f1.p.y + n01y * f1.p.r,
          pz: f1.p.z + n01z * f1.p.r,
          nx: n01x,
          ny: n01y,
          nz: n01z,
          rgb,
        };
        const v11 = {
          px: f1.p.x + n11x * f1.p.r,
          py: f1.p.y + n11y * f1.p.r,
          pz: f1.p.z + n11z * f1.p.r,
          nx: n11x,
          ny: n11y,
          nz: n11z,
          rgb,
        };

        pushTri(v00, v10, v11);
        pushTri(v00, v11, v01);
      }
    }

    if (capEnds && frames.length >= 2) {
      const fStart = frames[0];
      const fEnd = frames[frames.length - 1];
      const cStart = {
        px: fStart.p.x,
        py: fStart.p.y,
        pz: fStart.p.z,
        nx: -fStart.tx,
        ny: -fStart.ty,
        nz: -fStart.tz,
        rgb,
      };
      const cEnd = {
        px: fEnd.p.x,
        py: fEnd.p.y,
        pz: fEnd.p.z,
        nx: fEnd.tx,
        ny: fEnd.ty,
        nz: fEnd.tz,
        rgb,
      };
      for (let s = 0; s < radialSegments; s++) {
        const a0 = (s / radialSegments) * Math.PI * 2;
        const a1 = ((s + 1) / radialSegments) * Math.PI * 2;
        const ca0 = Math.cos(a0);
        const sa0 = Math.sin(a0);
        const ca1 = Math.cos(a1);
        const sa1 = Math.sin(a1);

        const sA = {
          px: fStart.p.x + (fStart.nx * ca0 + fStart.bx * sa0) * fStart.p.r,
          py: fStart.p.y + (fStart.ny * ca0 + fStart.by * sa0) * fStart.p.r,
          pz: fStart.p.z + (fStart.nz * ca0 + fStart.bz * sa0) * fStart.p.r,
          nx: -fStart.tx,
          ny: -fStart.ty,
          nz: -fStart.tz,
          rgb,
        };
        const sB = {
          px: fStart.p.x + (fStart.nx * ca1 + fStart.bx * sa1) * fStart.p.r,
          py: fStart.p.y + (fStart.ny * ca1 + fStart.by * sa1) * fStart.p.r,
          pz: fStart.p.z + (fStart.nz * ca1 + fStart.bz * sa1) * fStart.p.r,
          nx: -fStart.tx,
          ny: -fStart.ty,
          nz: -fStart.tz,
          rgb,
        };
        pushTri(cStart, sB, sA);

        const eA = {
          px: fEnd.p.x + (fEnd.nx * ca0 + fEnd.bx * sa0) * fEnd.p.r,
          py: fEnd.p.y + (fEnd.ny * ca0 + fEnd.by * sa0) * fEnd.p.r,
          pz: fEnd.p.z + (fEnd.nz * ca0 + fEnd.bz * sa0) * fEnd.p.r,
          nx: fEnd.tx,
          ny: fEnd.ty,
          nz: fEnd.tz,
          rgb,
        };
        const eB = {
          px: fEnd.p.x + (fEnd.nx * ca1 + fEnd.bx * sa1) * fEnd.p.r,
          py: fEnd.p.y + (fEnd.ny * ca1 + fEnd.by * sa1) * fEnd.p.r,
          pz: fEnd.p.z + (fEnd.nz * ca1 + fEnd.bz * sa1) * fEnd.p.r,
          nx: fEnd.tx,
          ny: fEnd.ty,
          nz: fEnd.tz,
          rgb,
        };
        pushTri(cEnd, eA, eB);
      }
    }
  }

  function build() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    if (typeof geometry.computeBoundingBox === 'function') geometry.computeBoundingBox();
    if (typeof geometry.computeBoundingSphere === 'function') geometry.computeBoundingSphere();
    return geometry;
  }

  return { addLatheBand, addTubeChain, build };
}

/**
 * Adds a sleek molded Cyber-Rose tape-clip collar with side-lug eyelet hook at height yCenter.
 */
function addTapeClipCollar(builder, yCenter, sideSign) {
  const rShaft = shaftRadiusAt(yCenter);
  const rCollarOuter = rShaft + 0.0058;
  const rCollarLip = rShaft + 0.0032;

  // Molded rounded collar band wrapping the shaft
  builder.addLatheBand(
    [
      { r: rShaft + 0.0005, y: yCenter - 0.017, hex: POLE_COLORS.cyberRoseDark },
      { r: rCollarLip, y: yCenter - 0.014, hex: POLE_COLORS.cyberRose },
      { r: rCollarOuter, y: yCenter - 0.008, hex: POLE_COLORS.cyberRose },
      { r: rCollarOuter, y: yCenter + 0.008, hex: POLE_COLORS.cyberRose },
      { r: rCollarLip, y: yCenter + 0.014, hex: POLE_COLORS.cyberRose },
      { r: rShaft + 0.0005, y: yCenter + 0.017, hex: POLE_COLORS.cyberRoseDark },
    ],
    12,
    POLE_COLORS.cyberRose,
    { smoothVertical: true, closeBottom: true, closeTop: true }
  );

  // Curved primary eyelet hook on +X (or sideSign * X) for feeding racing tape
  const hookBaseX = sideSign * (rCollarOuter - 0.0015);
  const hookPoints = [
    { x: hookBaseX, y: yCenter - 0.009, z: 0, r: 0.0036 },
    { x: hookBaseX + sideSign * 0.0085, y: yCenter - 0.008, z: 0, r: 0.0035 },
    { x: hookBaseX + sideSign * 0.0135, y: yCenter - 0.002, z: 0, r: 0.0033 },
    { x: hookBaseX + sideSign * 0.0138, y: yCenter + 0.006, z: 0, r: 0.0032 },
    { x: hookBaseX + sideSign * 0.0095, y: yCenter + 0.012, z: 0, r: 0.0030 },
    { x: hookBaseX + sideSign * 0.0025, y: yCenter + 0.013, z: 0, r: 0.0028 },
  ];
  builder.addTubeChain(hookPoints, 6, POLE_COLORS.cyberRose, true);

  // Small opposite rounded retention lug on -sideSign * X
  const lugBaseX = -sideSign * (rCollarOuter - 0.0015);
  const lugPoints = [
    { x: lugBaseX, y: yCenter - 0.005, z: 0, r: 0.0028 },
    { x: lugBaseX - sideSign * 0.0065, y: yCenter, z: 0, r: 0.0030 },
    { x: lugBaseX, y: yCenter + 0.005, z: 0, r: 0.0028 },
  ];
  builder.addTubeChain(lugPoints, 6, POLE_COLORS.cyberRoseDark, true);
}

/**
 * Builds the single merged UCI World Cup DH race pole BufferGeometry (1 draw call for InstancedMesh).
 */
function buildRacePoleGeometry(THREE) {
  const builder = createMergedMeshBuilder(THREE);

  // 1. Embedded steel ground spike (y = -0.24m to y = 0.0m, brushed dark steel #3a404a)
  builder.addLatheBand(
    [
      { r: 0.0, y: -0.24, hex: POLE_COLORS.steelTip },
      { r: 0.0065, y: -0.215, hex: POLE_COLORS.steelTip },
      { r: 0.0135, y: -0.175, hex: POLE_COLORS.steel },
      { r: 0.016, y: -0.06, hex: POLE_COLORS.steel },
      { r: 0.0175, y: 0.0, hex: POLE_COLORS.steel },
    ],
    10,
    POLE_COLORS.steel,
    { smoothVertical: true, closeTop: true }
  );

  // 2. Rubber ground collar / mud flange (y = -0.01m to +0.045m, matte black #181a20)
  builder.addLatheBand(
    [
      { r: 0.018, y: -0.01, hex: POLE_COLORS.rubber },
      { r: 0.028, y: -0.01, hex: POLE_COLORS.rubber },
      { r: 0.030, y: 0.008, hex: POLE_COLORS.rubber },
      { r: 0.027, y: 0.018, hex: POLE_COLORS.rubber },
      { r: 0.024, y: 0.032, hex: POLE_COLORS.rubber },
      { r: 0.022, y: 0.045, hex: POLE_COLORS.rubber },
    ],
    12,
    POLE_COLORS.rubber,
    { smoothVertical: false, closeBottom: true, closeTop: true }
  );

  // 3. Tapered flexible fiberglass shaft (y = 0.04m to 1.00m, rBottom=0.020 -> rTop=0.014, 10 radial segments)
  // Lower graphite-carbon section (y = 0.04..0.68)
  builder.addLatheBand(
    [
      { r: shaftRadiusAt(0.04), y: 0.04, hex: POLE_COLORS.shaft },
      { r: shaftRadiusAt(0.36), y: 0.36, hex: POLE_COLORS.shaft },
      { r: shaftRadiusAt(0.68), y: 0.68, hex: POLE_COLORS.shaft },
    ],
    10,
    POLE_COLORS.shaft,
    { smoothVertical: true }
  );

  // High-visibility white reflective band (y = 0.68..0.78)
  builder.addLatheBand(
    [
      { r: shaftRadiusAt(0.68) + 0.0005, y: 0.68, hex: POLE_COLORS.reflectiveBand },
      { r: shaftRadiusAt(0.73) + 0.0005, y: 0.73, hex: POLE_COLORS.reflectiveBand },
      { r: shaftRadiusAt(0.78) + 0.0005, y: 0.78, hex: POLE_COLORS.reflectiveBand },
    ],
    10,
    POLE_COLORS.reflectiveBand,
    { smoothVertical: true, closeBottom: true, closeTop: true }
  );

  // Upper graphite-carbon section (y = 0.78..1.00)
  builder.addLatheBand(
    [
      { r: shaftRadiusAt(0.78), y: 0.78, hex: POLE_COLORS.shaft },
      { r: shaftRadiusAt(0.9), y: 0.9, hex: POLE_COLORS.shaft },
      { r: shaftRadiusAt(1.0), y: 1.0, hex: POLE_COLORS.shaft },
    ],
    10,
    POLE_COLORS.shaft,
    { smoothVertical: true, closeTop: true }
  );

  // 4. Two molded Cyber-Rose (#ff3d9a) tape-clip collars + eyelet hooks at y = 0.90m and y = 0.50m
  addTapeClipCollar(builder, 0.9, 1);
  addTapeClipCollar(builder, 0.5, 1);

  // 5. Rounded soft-rubber safety cap (y = 1.00m to 1.045m) with thin Cyber-Rose accent ring
  builder.addLatheBand(
    [
      { r: shaftRadiusAt(1.0) + 0.0005, y: 0.996, hex: POLE_COLORS.cyberRoseDark },
      { r: 0.0168, y: 0.999, hex: POLE_COLORS.cyberRose },
      { r: 0.0168, y: 1.004, hex: POLE_COLORS.cyberRose },
      { r: 0.0155, y: 1.006, hex: POLE_COLORS.cyberRoseDark },
    ],
    12,
    POLE_COLORS.cyberRose,
    { smoothVertical: true, closeBottom: true }
  );

  // Dome hemisphere cap in matte dark graphite (#1c1e26)
  const capProfile = [];
  const capSteps = 6;
  for (let i = 0; i <= capSteps; i++) {
    const phi = (i / capSteps) * (Math.PI / 2);
    const r = Math.max(0, 0.0172 * Math.cos(phi));
    const y = 1.005 + 0.04 * Math.sin(phi); // top apex = 1.045m
    capProfile.push({ r, y, hex: POLE_COLORS.safetyCap });
  }
  builder.addLatheBand(capProfile, 12, POLE_COLORS.safetyCap, {
    smoothVertical: true,
    closeBottom: true,
  });

  return builder.build();
}

/**
 * Computes deterministic polyethylene crinkle height in [0, 1] for bump/roughness maps.
 */
function sampleCrinkleHeight(u, v) {
  const twoPi = Math.PI * 2;
  const diag1 = Math.sin((u * 6 + v * 2.2) * twoPi);
  const diag2 = Math.sin((u * 13 - v * 3.1) * twoPi + 1.1);
  const horiz = Math.sin((v * 5 + Math.sin(u * 4 * twoPi) * 0.25) * twoPi);
  const micro = Math.sin((u * 29 + v * 11) * twoPi + 0.4) * 0.35;
  const edgeWave = Math.cos((v - 0.5) * Math.PI * 2) * 0.25;
  const combined = diag1 * 0.32 + diag2 * 0.2 + horiz * 0.26 + micro * 0.12 + edgeWave * 0.1;
  return Math.max(0, Math.min(1, 0.5 + combined * 0.46));
}

function configureTexture(THREE, tex, isColor) {
  if (!tex) return tex;
  if ('wrapS' in tex && THREE.RepeatWrapping !== undefined) {
    tex.wrapS = THREE.RepeatWrapping;
  }
  if ('wrapT' in tex && THREE.RepeatWrapping !== undefined) {
    tex.wrapT = THREE.RepeatWrapping;
  }
  if ('anisotropy' in tex) {
    tex.anisotropy = 8;
  }
  if (isColor && 'colorSpace' in tex && THREE.SRGBColorSpace !== undefined) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  if ('needsUpdate' in tex) {
    tex.needsUpdate = true;
  }
  return tex;
}

/**
 * Builds procedural CanvasTexture (512x128) in browser environments,
 * with a clean headless DataTexture fallback in Node / non-DOM contexts.
 */
function buildTapeTextures(THREE) {
  const W = 512;
  const H = 128;
  const hasDom =
    typeof document !== 'undefined' &&
    document !== null &&
    typeof document.createElement === 'function';

  if (hasDom) {
    // --- ALBEDO MAP ---
    const mapCanvas = document.createElement('canvas');
    mapCanvas.width = W;
    mapCanvas.height = H;
    const ctx = mapCanvas.getContext('2d');

    // Clean muted off-white vinyl base (v24 toned down for dusk/dawn)
    ctx.fillStyle = '#cfd0d6';
    ctx.fillRect(0, 0, W, H);

    // Alternating diagonal hazard chevrons: Cyber-Rose (#f03a8e) + dark graphite (#1e1a24) micro-stripes
    const period = 64;
    const slant = 38;
    for (let x = -period * 2; x < W + period * 2; x += period) {
      // Main Cyber-Rose chevron band
      ctx.fillStyle = '#f03a8e';
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 30, 0);
      ctx.lineTo(x + 30 + slant, H);
      ctx.lineTo(x + slant, H);
      ctx.closePath();
      ctx.fill();

      // Leading dark graphite micro-stripe
      ctx.fillStyle = '#1e1a24';
      ctx.beginPath();
      ctx.moveTo(x - 3, 0);
      ctx.lineTo(x + 2, 0);
      ctx.lineTo(x + 2 + slant, H);
      ctx.lineTo(x - 3 + slant, H);
      ctx.closePath();
      ctx.fill();

      // Trailing dark graphite micro-stripe
      ctx.beginPath();
      ctx.moveTo(x + 30, 0);
      ctx.lineTo(x + 33, 0);
      ctx.lineTo(x + 33 + slant, H);
      ctx.lineTo(x + 30 + slant, H);
      ctx.closePath();
      ctx.fill();
    }

    // Center typography backing strip (semi-opaque soft ribbon so text reads crisply)
    ctx.fillStyle = 'rgba(24, 20, 30, 0.86)';
    ctx.fillRect(0, 46, W, 36);
    ctx.fillStyle = '#ff3d9a';
    ctx.fillRect(0, 45, W, 2);
    ctx.fillRect(0, 81, W, 2);

    // Printed branding typography
    ctx.font = 'bold 20px "Inter", "Arial", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#cfd0d6';
    ctx.fillText('ROSELINE // APEX DH-29', W * 0.25, 64);
    ctx.fillText('ROSELINE // APEX DH-29', W * 0.75, 64);

    // Reinforced top & bottom tape edges
    ctx.fillStyle = 'rgba(22, 18, 28, 0.55)';
    ctx.fillRect(0, 0, W, 8);
    ctx.fillRect(0, H - 8, W, 8);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.fillRect(0, 8, W, 3);
    ctx.fillRect(0, H - 11, W, 3);

    // Subtle horizontal crease / crinkle shading overlay
    const imgData = ctx.getImageData(0, 0, W, H);
    const px = imgData.data;
    for (let y = 0; y < H; y++) {
      const v = y / H;
      for (let x = 0; x < W; x++) {
        const u = x / W;
        const h = sampleCrinkleHeight(u, v);
        const shade = 0.9 + h * 0.17; // soft satin highlights/creases
        const idx = (y * W + x) * 4;
        px[idx] = Math.min(255, Math.max(0, Math.round(px[idx] * shade)));
        px[idx + 1] = Math.min(255, Math.max(0, Math.round(px[idx + 1] * shade)));
        px[idx + 2] = Math.min(255, Math.max(0, Math.round(px[idx + 2] * shade)));
      }
    }
    ctx.putImageData(imgData, 0, 0);

    // --- BUMP MAP ---
    const bumpCanvas = document.createElement('canvas');
    bumpCanvas.width = W;
    bumpCanvas.height = H;
    const bCtx = bumpCanvas.getContext('2d');
    const bImg = bCtx.createImageData(W, H);
    const bPx = bImg.data;

    // --- ROUGHNESS MAP ---
    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = W;
    roughCanvas.height = H;
    const rCtx = roughCanvas.getContext('2d');
    const rImg = rCtx.createImageData(W, H);
    const rPx = rImg.data;

    for (let y = 0; y < H; y++) {
      const v = y / H;
      const isEdge = y < 8 || y >= H - 8;
      for (let x = 0; x < W; x++) {
        const u = x / W;
        const h = sampleCrinkleHeight(u, v);
        const bumpVal = Math.round(Math.min(255, Math.max(0, (h * 0.85 + (isEdge ? 0.15 : 0)) * 255)));
        // Matte-satin polyethylene roughness band (slightly rougher in creases, smoother on ridges)
        const roughVal = Math.round(170 + (1 - h) * 70 + (isEdge ? 12 : 0));
        const idx = (y * W + x) * 4;

        bPx[idx] = bumpVal;
        bPx[idx + 1] = bumpVal;
        bPx[idx + 2] = bumpVal;
        bPx[idx + 3] = 255;

        const rClamped = Math.min(255, Math.max(0, roughVal));
        rPx[idx] = rClamped;
        rPx[idx + 1] = rClamped;
        rPx[idx + 2] = rClamped;
        rPx[idx + 3] = 255;
      }
    }
    bCtx.putImageData(bImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);

    const map = configureTexture(THREE, new THREE.CanvasTexture(mapCanvas), true);
    const bumpMap = configureTexture(THREE, new THREE.CanvasTexture(bumpCanvas), false);
    const roughnessMap = configureTexture(THREE, new THREE.CanvasTexture(roughCanvas), false);

    return { map, bumpMap, roughnessMap };
  }

  // Headless fallback: DataTexture (512x128 RGBA)
  const mapData = new Uint8Array(W * H * 4);
  const bumpData = new Uint8Array(W * H * 4);
  const roughData = new Uint8Array(W * H * 4);

  const rose = [0xf0, 0x3a, 0x8e];
  const offWhite = [0xcf, 0xd0, 0xd6];
  const graphite = [0x1e, 0x1a, 0x24];

  for (let y = 0; y < H; y++) {
    const v = y / H;
    const isEdge = y < 8 || y >= H - 8;
    const isBanner = y >= 46 && y < 82;
    const isBannerRule = y === 45 || y === 46 || y === 81 || y === 82;

    for (let x = 0; x < W; x++) {
      const u = x / W;
      const h = sampleCrinkleHeight(u, v);
      const shade = 0.9 + h * 0.17;
      const slantOffset = v * 38;
      const phase = (((x - slantOffset) % 64) + 64) % 64;

      let rgb = offWhite;
      if (isBannerRule) {
        rgb = rose;
      } else if (isBanner) {
        rgb = graphite;
      } else if (phase < 4 || (phase >= 30 && phase < 33)) {
        rgb = graphite;
      } else if (phase >= 4 && phase < 30) {
        rgb = rose;
      }

      const idx = (y * W + x) * 4;
      const edgeDarken = isEdge ? 0.62 : 1.0;

      mapData[idx] = Math.min(255, Math.max(0, Math.round(rgb[0] * shade * edgeDarken)));
      mapData[idx + 1] = Math.min(255, Math.max(0, Math.round(rgb[1] * shade * edgeDarken)));
      mapData[idx + 2] = Math.min(255, Math.max(0, Math.round(rgb[2] * shade * edgeDarken)));
      mapData[idx + 3] = 255;

      const bumpVal = Math.round(Math.min(255, Math.max(0, (h * 0.85 + (isEdge ? 0.15 : 0)) * 255)));
      bumpData[idx] = bumpVal;
      bumpData[idx + 1] = bumpVal;
      bumpData[idx + 2] = bumpVal;
      bumpData[idx + 3] = 255;

      const roughVal = Math.min(255, Math.max(0, Math.round(170 + (1 - h) * 70 + (isEdge ? 12 : 0))));
      roughData[idx] = roughVal;
      roughData[idx + 1] = roughVal;
      roughData[idx + 2] = roughVal;
      roughData[idx + 3] = 255;
    }
  }

  const rgbaFormat = THREE.RGBAFormat !== undefined ? THREE.RGBAFormat : 1023;
  const map = configureTexture(THREE, new THREE.DataTexture(mapData, W, H, rgbaFormat), true);
  const bumpMap = configureTexture(THREE, new THREE.DataTexture(bumpData, W, H, rgbaFormat), false);
  const roughnessMap = configureTexture(THREE, new THREE.DataTexture(roughData, W, H, rgbaFormat), false);

  return { map, bumpMap, roughnessMap };
}

/**
 * Creates the full UCI World Cup DH race pole & course tape asset pack.
 * @param {object} THREE - The Three.js module namespace (no bare imports).
 */
export function createCourseTapeAssets(THREE) {
  if (!THREE) {
    throw new Error('createCourseTapeAssets(THREE) requires a valid THREE namespace object.');
  }

  const poleGeometry = buildRacePoleGeometry(THREE);
  const poleMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.58,
    metalness: 0.18,
  });

  const tapeTextures = buildTapeTextures(THREE);
  const tapeMaterialConfig = {
    map: tapeTextures.map,
    bumpMap: tapeTextures.bumpMap,
    bumpScale: 0.018,
    roughness: 0.48,
    metalness: 0.04,
    opacity: 0.94,
    widthM: 0.072,
  };

  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    if (poleGeometry && typeof poleGeometry.dispose === 'function') poleGeometry.dispose();
    if (poleMaterial && typeof poleMaterial.dispose === 'function') poleMaterial.dispose();
    if (tapeTextures.map && typeof tapeTextures.map.dispose === 'function') tapeTextures.map.dispose();
    if (tapeTextures.bumpMap && typeof tapeTextures.bumpMap.dispose === 'function') tapeTextures.bumpMap.dispose();
    if (tapeTextures.roughnessMap && typeof tapeTextures.roughnessMap.dispose === 'function') {
      tapeTextures.roughnessMap.dispose();
    }
  }

  return {
    poleGeometry,
    poleMaterial,
    tapeTextures,
    tapeMaterialConfig,
    dispose,
  };
}
