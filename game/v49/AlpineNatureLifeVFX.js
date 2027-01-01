/**
 * AlpineNatureLifeVFX.js
 * Standalone, 100% offline Three.js ES module providing subtle, photorealistic
 * living alpine micro-life and waterfall mist for APEX DH-29:
 *   1. Golden-hour waterfall mist plumes & glistening spray droplets
 *   2. 3D animated alpine mountain butterflies (Apollo & Mountain Swallowtail)
 *   3. Floating sunlit alpine pollen / dandelion seed motes
 *
 * Exports:
 *   createAlpineNatureLife(THREE, options = {})
 *     -> { group, update(dt), setQuality(q), dispose() }
 *
 * Zero external assets, zero per-frame GC allocations.
 */

const QUALITY_PRESETS = {
  low: { mist: 10, spray: 24, butterflies: 10, pollen: 40 },
  medium: { mist: 16, spray: 48, butterflies: 12, pollen: 50 },
  high: { mist: 24, spray: 72, butterflies: 14, pollen: 60 },
  ultra: { mist: 32, spray: 96, butterflies: 16, pollen: 70 },
};

const MAX_MIST = QUALITY_PRESETS.ultra.mist;
const MAX_SPRAY = QUALITY_PRESETS.ultra.spray;
const MAX_BUTTERFLIES = QUALITY_PRESETS.ultra.butterflies;
const MAX_POLLEN = QUALITY_PRESETS.ultra.pollen;

const TWO_PI = Math.PI * 2;

function createSeededRng(seed) {
  let s = (seed >>> 0) || 0x29a7c3d1;
  return function next() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

/**
 * Soft multi-lobe radial-feathered mist cloud texture (128x128).
 * Zero hard edges: every lobe falls off smoothly to alpha 0 inside the border.
 */
function createMistTexture(THREE, rng) {
  const size = 128;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Soft base cloud lobes
  const lobeCount = 14;
  for (let i = 0; i < lobeCount; i++) {
    const angle = (i / lobeCount) * TWO_PI + (rng() - 0.5) * 0.6;
    const dist = (0.04 + rng() * 0.2) * size;
    const lx = cx + Math.cos(angle) * dist;
    const ly = cy + Math.sin(angle) * dist;
    const radius = (0.18 + rng() * 0.16) * size;

    const grad = ctx.createRadialGradient(lx, ly, 0, lx, ly, radius);
    const warm = i < 6;
    const r = warm ? 255 : 226;
    const g = warm ? 245 : 235;
    const b = warm ? 228 : 243;
    const alpha = 0.08 + rng() * 0.09;

    grad.addColorStop(0.0, `rgba(${r},${g},${b},${alpha.toFixed(3)})`);
    grad.addColorStop(0.45, `rgba(${r},${g},${b},${(alpha * 0.55).toFixed(3)})`);
    grad.addColorStop(0.78, `rgba(${r},${g},${b},${(alpha * 0.16).toFixed(3)})`);
    grad.addColorStop(1.0, `rgba(${r},${g},${b},0)`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(lx, ly, radius, 0, TWO_PI);
    ctx.fill();
  }

  // Sunlit core highlight
  const coreGrad = ctx.createRadialGradient(cx - 4, cy - 5, 0, cx, cy, size * 0.34);
  coreGrad.addColorStop(0.0, 'rgba(255,248,234,0.28)');
  coreGrad.addColorStop(0.5, 'rgba(244,240,234,0.12)');
  coreGrad.addColorStop(1.0, 'rgba(224,232,240,0)');
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.34, 0, TWO_PI);
  ctx.fill();

  // Enforce zero-alpha feathered outer boundary so billboard edges never clip
  const imgData = ctx.getImageData(0, 0, size, size);
  const data = imgData.data;
  const invHalf = 2 / size;
  for (let y = 0; y < size; y++) {
    const dy = (y + 0.5) * invHalf - 1;
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) * invHalf - 1;
      const r2 = dx * dx + dy * dy;
      if (r2 >= 1) {
        data[(y * size + x) * 4 + 3] = 0;
      } else {
        const edge = 1 - r2;
        const mask = edge * edge;
        // Subtle deterministic grain to break up banding
        const grain = 0.88 + 0.24 * Math.sin((x * 12.9898 + y * 78.233) * 0.37);
        const idx = (y * size + x) * 4 + 3;
        data[idx] = Math.min(255, Math.max(0, Math.round(data[idx] * mask * grain)));
      }
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  if ('colorSpace' in tex && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  return tex;
}

/**
 * Tiny glistening water spray droplet sprite texture (64x64).
 */
function createSprayTexture(THREE) {
  const size = 64;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const c = size * 0.5;
  const grad = ctx.createRadialGradient(c, c, 0, c, c, c * 0.92);
  grad.addColorStop(0.0, 'rgba(255,253,246,0.95)');
  grad.addColorStop(0.22, 'rgba(244,248,255,0.68)');
  grad.addColorStop(0.55, 'rgba(214,229,242,0.2)');
  grad.addColorStop(1.0, 'rgba(200,220,238,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  if ('colorSpace' in tex && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  return tex;
}

/**
 * Warm golden-hour pollen / dandelion seed mote texture (64x64).
 */
function createPollenTexture(THREE) {
  const size = 64;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const c = size * 0.5;

  const halo = ctx.createRadialGradient(c, c, 0, c, c, c * 0.95);
  halo.addColorStop(0.0, 'rgba(255,248,214,1.0)');
  halo.addColorStop(0.18, 'rgba(255,232,168,0.82)');
  halo.addColorStop(0.45, 'rgba(255,212,130,0.26)');
  halo.addColorStop(0.75, 'rgba(255,198,110,0.06)');
  halo.addColorStop(1.0, 'rgba(255,190,100,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, size, size);

  // Subtle seed wisps
  ctx.strokeStyle = 'rgba(255,246,216,0.24)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TWO_PI + 0.25;
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.lineTo(c + Math.cos(a) * c * 0.55, c + Math.sin(a) * c * 0.55);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  if ('colorSpace' in tex && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  return tex;
}

/**
 * Procedural painted butterfly wing texture (128x128).
 * Hinge is along u=0 (left edge); wing extends outward to u=1.
 * variant: 'apollo' (warm alpine cream/amber) or 'swallowtail' (yellow/black).
 */
function createButterflyWingTexture(THREE, variant) {
  const size = 128;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  ctx.save();
  // Clip to delicate forewing + hindwing silhouette (hinge at x=0)
  ctx.beginPath();
  ctx.moveTo(2, 54);
  // Forewing leading edge sweeping up & out
  ctx.bezierCurveTo(20, 26, 78, 8, 118, 18);
  // Forewing outer edge rounding gently downward
  ctx.bezierCurveTo(126, 26, 118, 56, 86, 68);
  // Waist notch between forewing and hindwing
  ctx.bezierCurveTo(70, 72, 68, 76, 84, 84);
  // Hindwing outer scalloped contour
  ctx.bezierCurveTo(96, 94, 92, 112, 70, 118);
  if (variant === 'swallowtail') {
    // Subtle swallowtail projection
    ctx.lineTo(66, 127);
    ctx.lineTo(59, 118);
  }
  // Hindwing inner edge curving back to thorax
  ctx.bezierCurveTo(38, 116, 14, 102, 2, 78);
  ctx.closePath();
  ctx.clip();

  if (variant === 'apollo') {
    // Alpine Apollo: warm ivory/cream with charcoal marginal dusting & amber-red ocelli
    const base = ctx.createLinearGradient(0, 10, size, size);
    base.addColorStop(0.0, '#f3ebd7');
    base.addColorStop(0.55, '#faf3e2');
    base.addColorStop(0.85, '#eadec4');
    base.addColorStop(1.0, '#9e9588');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, size, size);

    // Translucent smoky outer margin on forewing
    const margin = ctx.createRadialGradient(118, 34, 4, 110, 42, 46);
    margin.addColorStop(0.0, 'rgba(66,58,50,0.62)');
    margin.addColorStop(0.65, 'rgba(92,82,70,0.22)');
    margin.addColorStop(1.0, 'rgba(120,110,98,0)');
    ctx.fillStyle = margin;
    ctx.fillRect(60, 0, 70, 78);

    // Delicate wing veins
    ctx.strokeStyle = 'rgba(72,62,52,0.42)';
    ctx.lineWidth = 1.6;
    const veins = [
      [4, 54, 110, 22],
      [4, 56, 108, 40],
      [4, 58, 92, 58],
      [4, 68, 82, 92],
      [4, 72, 66, 112],
      [4, 74, 40, 110],
    ];
    for (let i = 0; i < veins.length; i++) {
      const v = veins[i];
      ctx.beginPath();
      ctx.moveTo(v[0], v[1]);
      ctx.quadraticCurveTo(v[2] * 0.5, (v[1] + v[3]) * 0.48, v[2], v[3]);
      ctx.stroke();
    }

    // Charcoal spots on forewing
    ctx.fillStyle = 'rgba(54,47,40,0.78)';
    const spots = [
      [48, 34, 6.5, 5],
      [70, 30, 5.5, 4.5],
      [62, 52, 5, 4.2],
    ];
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      ctx.beginPath();
      ctx.ellipse(s[0], s[1], s[2], s[3], -0.2, 0, TWO_PI);
      ctx.fill();
    }

    // Signature Apollo warm amber-crimson ocelli (eyespots) on hindwing
    const ocelli = [
      [46, 86, 10.5],
      [34, 102, 7.5],
    ];
    for (let i = 0; i < ocelli.length; i++) {
      const o = ocelli[i];
      ctx.fillStyle = 'rgba(46,38,32,0.88)';
      ctx.beginPath();
      ctx.arc(o[0], o[1], o[2], 0, TWO_PI);
      ctx.fill();
      ctx.fillStyle = '#c8582d';
      ctx.beginPath();
      ctx.arc(o[0], o[1], o[2] * 0.76, 0, TWO_PI);
      ctx.fill();
      ctx.fillStyle = '#f8e6c8';
      ctx.beginPath();
      ctx.arc(o[0] - 1.2, o[1] - 1.2, o[2] * 0.28, 0, TWO_PI);
      ctx.fill();
    }
  } else {
    // Mountain Swallowtail: warm buttercup yellow with charcoal veins & border
    const base = ctx.createLinearGradient(0, 14, size, size);
    base.addColorStop(0.0, '#d8b44c');
    base.addColorStop(0.35, '#efd368');
    base.addColorStop(0.8, '#f5de7c');
    base.addColorStop(1.0, '#c8aa4a');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, size, size);

    // Dark basal shading near thorax
    const basal = ctx.createRadialGradient(8, 56, 4, 14, 60, 44);
    basal.addColorStop(0.0, 'rgba(34,30,24,0.72)');
    basal.addColorStop(1.0, 'rgba(34,30,24,0)');
    ctx.fillStyle = basal;
    ctx.fillRect(0, 12, 60, 86);

    // Dark charcoal outer band
    ctx.strokeStyle = 'rgba(34,30,26,0.9)';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(118, 16);
    ctx.bezierCurveTo(122, 42, 108, 60, 84, 68);
    ctx.stroke();

    ctx.lineWidth = 13;
    ctx.beginPath();
    ctx.moveTo(82, 82);
    ctx.bezierCurveTo(92, 98, 84, 114, 58, 118);
    ctx.stroke();

    // Strong dark slate veins
    ctx.strokeStyle = 'rgba(38,34,28,0.82)';
    ctx.lineWidth = 2.6;
    const veins = [
      [2, 54, 112, 20],
      [2, 56, 112, 36],
      [2, 58, 98, 54],
      [2, 68, 84, 90],
      [2, 72, 68, 112],
      [2, 76, 42, 114],
    ];
    for (let i = 0; i < veins.length; i++) {
      const v = veins[i];
      ctx.beginPath();
      ctx.moveTo(v[0], v[1]);
      ctx.quadraticCurveTo(v[2] * 0.48, (v[1] + v[3]) * 0.5, v[2], v[3]);
      ctx.stroke();
    }

    // Subtle yellow submarginal dots inside dark band
    ctx.fillStyle = '#f2d976';
    const dots = [
      [109, 28, 3.6],
      [103, 42, 3.4],
      [94, 55, 3.1],
      [81, 95, 3.0],
      [71, 106, 2.8],
    ];
    for (let i = 0; i < dots.length; i++) {
      ctx.beginPath();
      ctx.arc(dots[i][0], dots[i][1], dots[i][2], 0, TWO_PI);
      ctx.fill();
    }

    // Soft slate-blue dusting along hindwing band + warm amber tornal spot
    ctx.fillStyle = 'rgba(98,128,162,0.58)';
    ctx.beginPath();
    ctx.arc(62, 108, 5.5, 0, TWO_PI);
    ctx.fill();

    ctx.fillStyle = '#c45228';
    ctx.beginPath();
    ctx.arc(38, 108, 5.0, 0, TWO_PI);
    ctx.fill();
  }

  // Delicate dark edge contour
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  if ('colorSpace' in tex && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  return tex;
}

/**
 * Custom slight-cambered wing BufferGeometry hinged at x=0.
 * mirrorX = 1 for right wing, -1 for left wing.
 */
function createWingGeometry(THREE, mirrorX) {
  const span = 0.088 * mirrorX;
  const chord = 0.098;
  const cols = 3;
  const rows = 2;

  const positions = new Float32Array((cols + 1) * (rows + 1) * 3);
  const uvs = new Float32Array((cols + 1) * (rows + 1) * 2);
  const indices = [];

  let p = 0;
  let u = 0;
  for (let r = 0; r <= rows; r++) {
    const v = r / rows; // 0 = rear/bottom, 1 = leading/top
    const z = (0.5 - v) * chord;
    for (let c = 0; c <= cols; c++) {
      const f = c / cols; // 0 = thorax hinge, 1 = wingtip
      const x = f * span;
      // Subtle organic wing camber
      const camber = Math.sin(f * Math.PI) * 0.004 + (v - 0.5) * 0.002;
      positions[p++] = x;
      positions[p++] = camber;
      positions[p++] = z;
      uvs[u++] = f;
      uvs[u++] = v;
    }
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c;
      const b = a + 1;
      const d = (r + 1) * (cols + 1) + c;
      const e = d + 1;
      if (mirrorX > 0) {
        indices.push(a, d, b, b, d, e);
      } else {
        indices.push(a, b, d, b, e, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createAlpineNatureLife(THREE, options = {}) {
  const wf = options.waterfallPos || { x: 0, y: 0.4, z: -8 };
  const wfX = typeof wf.x === 'number' ? wf.x : 0;
  const wfY = typeof wf.y === 'number' ? wf.y : 0.4;
  const wfZ = typeof wf.z === 'number' ? wf.z : -8;
  const streamLength = typeof options.streamLength === 'number' ? options.streamLength : 24;
  const initialQuality = QUALITY_PRESETS[options.quality] ? options.quality : 'high';
  const rng = createSeededRng(options.seed || 294901);

  const group = new THREE.Group();
  group.name = 'AlpineNatureLifeVFX';

  // Track disposable resources
  const geometries = [];
  const materials = [];
  const textures = [];

  // ---------------------------------------------------------------------------
  // 1. Golden-Hour Waterfall Mist Plumes & Spray Droplets
  // ---------------------------------------------------------------------------
  const mistGroup = new THREE.Group();
  mistGroup.name = 'WaterfallMistPlumes';
  group.add(mistGroup);

  const mistTex = createMistTexture(THREE, rng);
  textures.push(mistTex);

  const mistSprites = [];
  const mistMaterials = [];
  const mistAge = new Float32Array(MAX_MIST);
  const mistLife = new Float32Array(MAX_MIST);
  const mistBaseX = new Float32Array(MAX_MIST);
  const mistBaseY = new Float32Array(MAX_MIST);
  const mistBaseZ = new Float32Array(MAX_MIST);
  const mistVelX = new Float32Array(MAX_MIST);
  const mistVelY = new Float32Array(MAX_MIST);
  const mistVelZ = new Float32Array(MAX_MIST);
  const mistStartScale = new Float32Array(MAX_MIST);
  const mistEndScale = new Float32Array(MAX_MIST);
  const mistBaseAlpha = new Float32Array(MAX_MIST);
  const mistRotSpeed = new Float32Array(MAX_MIST);
  const mistRot = new Float32Array(MAX_MIST);

  function resetMist(i, randomAge) {
    const spread = (rng() - 0.5) * 3.1;
    mistBaseX[i] = wfX + spread;
    mistBaseY[i] = wfY + 0.15 + rng() * 0.65;
    mistBaseZ[i] = wfZ + 0.35 + rng() * 1.45;
    mistVelX[i] = (spread * 0.12) + (rng() - 0.5) * 0.24;
    mistVelY[i] = 0.26 + rng() * 0.34;
    mistVelZ[i] = 0.28 + rng() * 0.42;
    mistLife[i] = 4.2 + rng() * 3.4;
    mistAge[i] = randomAge ? rng() * mistLife[i] : 0;
    mistStartScale[i] = 1.6 + rng() * 1.2;
    mistEndScale[i] = 4.2 + rng() * 2.5;
    mistBaseAlpha[i] = 0.18 + rng() * 0.16;
    mistRot[i] = rng() * TWO_PI;
    mistRotSpeed[i] = (rng() - 0.5) * 0.14;
  }

  for (let i = 0; i < MAX_MIST; i++) {
    const warmFactor = rng();
    const color = new THREE.Color().setRGB(
      0.92 + warmFactor * 0.08,
      0.91 + warmFactor * 0.04,
      0.86 + (1 - warmFactor) * 0.1
    );
    const mat = new THREE.SpriteMaterial({
      map: mistTex,
      color,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.renderOrder = 2;
    mistMaterials.push(mat);
    materials.push(mat);
    mistSprites.push(sprite);
    mistGroup.add(sprite);
    resetMist(i, true);
  }

  // Glistening cascade spray droplets
  const sprayTex = createSprayTexture(THREE);
  textures.push(sprayTex);

  const sprayPositions = new Float32Array(MAX_SPRAY * 3);
  const sprayVelX = new Float32Array(MAX_SPRAY);
  const sprayVelY = new Float32Array(MAX_SPRAY);
  const sprayVelZ = new Float32Array(MAX_SPRAY);
  const sprayAge = new Float32Array(MAX_SPRAY);
  const sprayLife = new Float32Array(MAX_SPRAY);

  function resetSpray(i, randomAge) {
    const x = wfX + (rng() - 0.5) * 2.1;
    const y = wfY + 0.35 + rng() * 1.6;
    const z = wfZ + 0.15 + rng() * 0.65;
    sprayPositions[i * 3] = x;
    sprayPositions[i * 3 + 1] = y;
    sprayPositions[i * 3 + 2] = z;

    const angle = (rng() - 0.5) * 1.4;
    const speed = 0.7 + rng() * 1.8;
    sprayVelX[i] = Math.sin(angle) * speed * 0.72;
    sprayVelY[i] = 1.0 + rng() * 1.8;
    sprayVelZ[i] = Math.cos(angle) * speed * 0.9 + 0.45;
    sprayLife[i] = 0.8 + rng() * 0.95;
    sprayAge[i] = randomAge ? rng() * sprayLife[i] : 0;

    if (randomAge) {
      const a = sprayAge[i];
      sprayPositions[i * 3] += sprayVelX[i] * a;
      sprayPositions[i * 3 + 1] += sprayVelY[i] * a - 1.7 * a * a;
      sprayPositions[i * 3 + 2] += sprayVelZ[i] * a;
      sprayVelY[i] -= 3.4 * a;
    }
  }

  for (let i = 0; i < MAX_SPRAY; i++) {
    resetSpray(i, true);
  }

  const sprayGeo = new THREE.BufferGeometry();
  const sprayPosAttr = new THREE.BufferAttribute(sprayPositions, 3);
  sprayPosAttr.setUsage(THREE.DynamicDrawUsage);
  sprayGeo.setAttribute('position', sprayPosAttr);
  geometries.push(sprayGeo);

  const sprayMat = new THREE.PointsMaterial({
    map: sprayTex,
    size: 0.11,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    color: 0xfff5e4,
  });
  materials.push(sprayMat);

  const sprayPoints = new THREE.Points(sprayGeo, sprayMat);
  sprayPoints.name = 'WaterfallSprayDroplets';
  sprayPoints.frustumCulled = false;
  group.add(sprayPoints);

  // ---------------------------------------------------------------------------
  // 2. 3D Animated Alpine Mountain Butterflies
  // ---------------------------------------------------------------------------
  const butterflyGroup = new THREE.Group();
  butterflyGroup.name = 'AlpineButterflies';
  group.add(butterflyGroup);

  const apolloTex = createButterflyWingTexture(THREE, 'apollo');
  const swallowtailTex = createButterflyWingTexture(THREE, 'swallowtail');
  textures.push(apolloTex, swallowtailTex);

  const rightWingGeo = createWingGeometry(THREE, 1);
  const leftWingGeo = createWingGeometry(THREE, -1);
  const bodyGeo = new THREE.CylinderGeometry(0.0028, 0.0018, 0.048, 5);
  bodyGeo.rotateX(Math.PI * 0.5);
  geometries.push(rightWingGeo, leftWingGeo, bodyGeo);

  const apolloMat = new THREE.MeshBasicMaterial({
    map: apolloTex,
    side: THREE.DoubleSide,
    alphaTest: 0.16,
    transparent: true,
    opacity: 0.96,
  });
  const swallowtailMat = new THREE.MeshBasicMaterial({
    map: swallowtailTex,
    side: THREE.DoubleSide,
    alphaTest: 0.16,
    transparent: true,
    opacity: 0.96,
  });
  const bodyMat = new THREE.MeshBasicMaterial({
    color: 0x2a241e,
  });
  materials.push(apolloMat, swallowtailMat, bodyMat);

  const bfNodes = [];
  const bfLeftWings = [];
  const bfRightWings = [];
  const bfAnchorX = new Float32Array(MAX_BUTTERFLIES);
  const bfAnchorY = new Float32Array(MAX_BUTTERFLIES);
  const bfAnchorZ = new Float32Array(MAX_BUTTERFLIES);
  const bfRadiusX = new Float32Array(MAX_BUTTERFLIES);
  const bfRadiusZ = new Float32Array(MAX_BUTTERFLIES);
  const bfAmpY = new Float32Array(MAX_BUTTERFLIES);
  const bfPathFreq = new Float32Array(MAX_BUTTERFLIES);
  const bfPhase = new Float32Array(MAX_BUTTERFLIES);
  const bfFlapFreq = new Float32Array(MAX_BUTTERFLIES);
  const bfFlapPhase = new Float32Array(MAX_BUTTERFLIES);
  const bfGlideFreq = new Float32Array(MAX_BUTTERFLIES);
  const bfGlidePhase = new Float32Array(MAX_BUTTERFLIES);
  const bfPrevX = new Float32Array(MAX_BUTTERFLIES);
  const bfPrevY = new Float32Array(MAX_BUTTERFLIES);
  const bfPrevZ = new Float32Array(MAX_BUTTERFLIES);

  for (let i = 0; i < MAX_BUTTERFLIES; i++) {
    const isApollo = i % 2 === 0;
    const mat = isApollo ? apolloMat : swallowtailMat;

    const root = new THREE.Group();
    const scale = 0.85 + rng() * 0.48;
    root.scale.set(scale, scale, scale);

    const body = new THREE.Mesh(bodyGeo, bodyMat);
    const lWing = new THREE.Mesh(leftWingGeo, mat);
    const rWing = new THREE.Mesh(rightWingGeo, mat);
    root.add(body, lWing, rWing);

    // Position over creekside wildflowers on either bank
    const bank = i % 2 === 0 ? -1 : 1;
    const along = 2.6 + ((i + 0.5) / MAX_BUTTERFLIES) * Math.max(8, streamLength - 4.5);
    bfAnchorX[i] = wfX + bank * (1.3 + rng() * 2.9);
    bfAnchorY[i] = wfY + 0.65 + rng() * 1.1;
    bfAnchorZ[i] = wfZ + along + (rng() - 0.5) * 1.4;
    bfRadiusX[i] = 0.75 + rng() * 1.35;
    bfRadiusZ[i] = 1.1 + rng() * 1.8;
    bfAmpY[i] = 0.22 + rng() * 0.34;
    bfPathFreq[i] = 0.28 + rng() * 0.22;
    bfPhase[i] = rng() * TWO_PI;
    bfFlapFreq[i] = 7.2 + rng() * 3.6;
    bfFlapPhase[i] = rng() * TWO_PI;
    bfGlideFreq[i] = 0.35 + rng() * 0.35;
    bfGlidePhase[i] = rng() * TWO_PI;

    const t0 = bfPhase[i];
    const x0 = bfAnchorX[i] + Math.sin(t0) * bfRadiusX[i];
    const y0 = bfAnchorY[i] + Math.sin(t0 * 2.3) * bfAmpY[i];
    const z0 = bfAnchorZ[i] + Math.sin(t0 * 0.5) * Math.cos(t0) * bfRadiusZ[i] * 2;
    root.position.set(x0, y0, z0);
    bfPrevX[i] = x0;
    bfPrevY[i] = y0;
    bfPrevZ[i] = z0;

    bfNodes.push(root);
    bfLeftWings.push(lWing);
    bfRightWings.push(rWing);
    butterflyGroup.add(root);
  }

  // ---------------------------------------------------------------------------
  // 3. Floating Sunlit Alpine Pollen / Seed Motes
  // ---------------------------------------------------------------------------
  const pollenTex = createPollenTexture(THREE);
  textures.push(pollenTex);

  const pollenPositions = new Float32Array(MAX_POLLEN * 3);
  const pollenColors = new Float32Array(MAX_POLLEN * 3);
  const pollenBaseY = new Float32Array(MAX_POLLEN);
  const pollenDriftX = new Float32Array(MAX_POLLEN);
  const pollenDriftZ = new Float32Array(MAX_POLLEN);
  const pollenBobAmp = new Float32Array(MAX_POLLEN);
  const pollenBobFreq = new Float32Array(MAX_POLLEN);
  const pollenPhase = new Float32Array(MAX_POLLEN);

  const corridorHalfW = 5.4;
  const corridorMinZ = wfZ + 0.5;
  const corridorMaxZ = wfZ + streamLength;

  for (let i = 0; i < MAX_POLLEN; i++) {
    pollenPositions[i * 3] = wfX + (rng() - 0.5) * corridorHalfW * 2;
    const py = wfY + 0.45 + rng() * 3.1;
    pollenPositions[i * 3 + 1] = py;
    pollenPositions[i * 3 + 2] = corridorMinZ + rng() * (corridorMaxZ - corridorMinZ);

    pollenBaseY[i] = py;
    pollenDriftX[i] = 0.08 + rng() * 0.16;
    pollenDriftZ[i] = 0.12 + rng() * 0.24;
    pollenBobAmp[i] = 0.14 + rng() * 0.26;
    pollenBobFreq[i] = 0.55 + rng() * 0.75;
    pollenPhase[i] = rng() * TWO_PI;

    // Warm golden-hour tint palette (honey gold to sunlit ivory)
    const t = rng();
    pollenColors[i * 3] = 1.0;
    pollenColors[i * 3 + 1] = 0.84 + t * 0.12;
    pollenColors[i * 3 + 2] = 0.52 + t * 0.28;
  }

  const pollenGeo = new THREE.BufferGeometry();
  const pollenPosAttr = new THREE.BufferAttribute(pollenPositions, 3);
  pollenPosAttr.setUsage(THREE.DynamicDrawUsage);
  pollenGeo.setAttribute('position', pollenPosAttr);
  pollenGeo.setAttribute('color', new THREE.BufferAttribute(pollenColors, 3));
  geometries.push(pollenGeo);

  const pollenMat = new THREE.PointsMaterial({
    map: pollenTex,
    size: 0.13,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexColors: true,
  });
  materials.push(pollenMat);

  const pollenPoints = new THREE.Points(pollenGeo, pollenMat);
  pollenPoints.name = 'AlpinePollenMotes';
  pollenPoints.frustumCulled = false;
  group.add(pollenPoints);

  // ---------------------------------------------------------------------------
  // State & Quality Control
  // ---------------------------------------------------------------------------
  let activeMist = QUALITY_PRESETS[initialQuality].mist;
  let activeSpray = QUALITY_PRESETS[initialQuality].spray;
  let activeButterflies = QUALITY_PRESETS[initialQuality].butterflies;
  let activePollen = QUALITY_PRESETS[initialQuality].pollen;
  let elapsed = 0;
  let disposed = false;

  function setQuality(q) {
    const preset = QUALITY_PRESETS[q] || QUALITY_PRESETS.high;
    activeMist = preset.mist;
    activeSpray = preset.spray;
    activeButterflies = preset.butterflies;
    activePollen = preset.pollen;

    for (let i = 0; i < MAX_MIST; i++) {
      mistSprites[i].visible = i < activeMist;
    }
    for (let i = 0; i < MAX_BUTTERFLIES; i++) {
      bfNodes[i].visible = i < activeButterflies;
    }
    sprayGeo.setDrawRange(0, activeSpray);
    pollenGeo.setDrawRange(0, activePollen);
  }

  setQuality(initialQuality);

  // ---------------------------------------------------------------------------
  // Zero-allocation Update Loop
  // ---------------------------------------------------------------------------
  function update(dt) {
    if (disposed) return;
    const step = dt > 0 ? (dt < 0.1 ? dt : 0.1) : 0;
    elapsed += step;

    // 1a. Update waterfall mist plumes
    for (let i = 0; i < activeMist; i++) {
      let age = mistAge[i] + step;
      const life = mistLife[i];
      if (age >= life) {
        resetMist(i, false);
        age = 0;
      }
      mistAge[i] = age;

      const u = age / life;
      // Smooth envelope: gentle rise, slow atmospheric fade
      const fadeIn = u < 0.24 ? u / 0.24 : 1.0;
      const fadeOut = u > 0.62 ? (1.0 - u) / 0.38 : 1.0;
      const env = fadeIn * fadeOut * fadeOut;

      const swirl = Math.sin(elapsed * 0.45 + i * 1.7) * 0.32 * u;
      const px = mistBaseX[i] + mistVelX[i] * age + swirl;
      const py = mistBaseY[i] + mistVelY[i] * age;
      const pz = mistBaseZ[i] + mistVelZ[i] * age;
      const s = mistStartScale[i] + (mistEndScale[i] - mistStartScale[i]) * u;

      const sprite = mistSprites[i];
      sprite.position.set(px, py, pz);
      sprite.scale.set(s, s * 0.82, 1);

      mistRot[i] += mistRotSpeed[i] * step;
      const mat = mistMaterials[i];
      mat.rotation = mistRot[i];
      mat.opacity = mistBaseAlpha[i] * env;
    }

    // 1b. Update cascade spray droplets
    for (let i = 0; i < activeSpray; i++) {
      let age = sprayAge[i] + step;
      const life = sprayLife[i];
      if (age >= life) {
        resetSpray(i, false);
        age = 0;
      }
      sprayAge[i] = age;

      const i3 = i * 3;
      const vy = sprayVelY[i] - 3.4 * step;
      sprayVelY[i] = vy;

      sprayPositions[i3] += sprayVelX[i] * step;
      sprayPositions[i3 + 1] += vy * step;
      sprayPositions[i3 + 2] += sprayVelZ[i] * step;
    }
    sprayPosAttr.needsUpdate = true;

    // 2. Update 3D alpine butterflies (figure-8 spline paths + async wing flaps)
    for (let i = 0; i < activeButterflies; i++) {
      const p = elapsed * bfPathFreq[i] + bfPhase[i];
      // Curved Lissajous / figure-8 path hovering above wildflowers
      const nx = bfAnchorX[i] + Math.sin(p) * bfRadiusX[i] + Math.sin(p * 1.9 + i) * 0.18;
      const ny = bfAnchorY[i] + Math.sin(p * 2.3) * bfAmpY[i] + Math.sin(elapsed * 3.1 + bfFlapPhase[i]) * 0.04;
      const nz = bfAnchorZ[i] + Math.sin(p * 2.0) * 0.5 * bfRadiusZ[i] + Math.cos(p * 0.65) * 0.6;

      const vx = nx - bfPrevX[i];
      const vy = ny - bfPrevY[i];
      const vz = nz - bfPrevZ[i];
      bfPrevX[i] = nx;
      bfPrevY[i] = ny;
      bfPrevZ[i] = nz;

      const node = bfNodes[i];
      node.position.set(nx, ny, nz);

      if (vx * vx + vz * vz > 1e-8) {
        const yaw = Math.atan2(vx, vz);
        const horiz = Math.sqrt(vx * vx + vz * vz);
        const pitch = -Math.atan2(vy, horiz) * 0.6;
        const bank = Math.sin(p * 2.0) * 0.24;
        node.rotation.set(pitch, yaw, bank);
      }

      // Natural asynchronous wing flap with occasional brief glides
      const glideWave = Math.sin(elapsed * bfGlideFreq[i] * TWO_PI + bfGlidePhase[i]);
      let wingAngle;
      if (glideWave > 0.72) {
        // Brief gentle dihedral glide
        wingAngle = 0.28 + Math.sin(elapsed * 2.2 + i) * 0.06;
      } else {
        const flap = Math.sin(elapsed * bfFlapFreq[i] * TWO_PI + bfFlapPhase[i]);
        wingAngle = flap * 1.08 + 0.14;
      }
      bfRightWings[i].rotation.z = wingAngle;
      bfLeftWings[i].rotation.z = -wingAngle;
    }

    // 3. Update floating sunlit pollen / seed motes
    const breeze = Math.sin(elapsed * 0.28) * 0.22;
    const corridorSpanZ = corridorMaxZ - corridorMinZ;
    for (let i = 0; i < activePollen; i++) {
      const i3 = i * 3;
      let px = pollenPositions[i3] + (pollenDriftX[i] + breeze) * step;
      let pz = pollenPositions[i3 + 2] + pollenDriftZ[i] * step;

      if (px > wfX + corridorHalfW) px -= corridorHalfW * 2;
      else if (px < wfX - corridorHalfW) px += corridorHalfW * 2;

      if (pz > corridorMaxZ) pz -= corridorSpanZ;
      else if (pz < corridorMinZ) pz += corridorSpanZ;

      const py = pollenBaseY[i] + Math.sin(elapsed * pollenBobFreq[i] + pollenPhase[i]) * pollenBobAmp[i];

      pollenPositions[i3] = px;
      pollenPositions[i3 + 1] = py;
      pollenPositions[i3 + 2] = pz;
    }
    pollenPosAttr.needsUpdate = true;
    // Gentle sunlit twinkle across the pollen field
    pollenMat.opacity = 0.66 + Math.sin(elapsed * 1.35) * 0.08;
  }

  // ---------------------------------------------------------------------------
  // Cleanup
  // ---------------------------------------------------------------------------
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (let i = 0; i < geometries.length; i++) {
      geometries[i].dispose();
    }
    for (let i = 0; i < materials.length; i++) {
      materials[i].dispose();
    }
    for (let i = 0; i < textures.length; i++) {
      textures[i].dispose();
    }
    if (group.parent) {
      group.parent.remove(group);
    }
  }

  return { group, update, setQuality, dispose };
}
