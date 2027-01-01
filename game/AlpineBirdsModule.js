/**
 * AlpineBirdsModule.js
 *
 * Standalone, 100% offline 3D soaring alpine golden eagles / hawks module.
 * Spawns a small flock of articulated eagles circling high in mountain
 * thermals ahead of the camera with natural banking, periodic wingbeat bursts,
 * long gliding arcs, and smooth anchor re-centering along the downhill track.
 *
 * Export contract:
 *   export function createAlpineBirds(THREE, options = {})
 *   → { group, update(dt, cameraPos, timeSec), setQuality(quality), dispose() }
 *
 * Zero bare 'three' imports; accepts THREE as the first argument.
 * Zero per-frame allocations inside update().
 * Zero shadow-pass cost (castShadow = false, receiveShadow = false).
 */

// ---------------------------------------------------------------------------
// Deterministic PRNG (Mulberry32) so bird placement & rhythms stay repeatable
// ---------------------------------------------------------------------------
function createRng(seed) {
  let a = (seed >>> 0) || 0x41a7f3c9;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function qualityToCount(quality, maxCount) {
  const q = typeof quality === 'string' ? quality.toLowerCase() : 'high';
  let desired = maxCount;
  if (q === 'low' || q === 'very_low' || q === 'minimal') {
    desired = 2;
  } else if (q === 'medium' || q === 'med') {
    desired = 4;
  } else if (q === 'high' || q === 'ultra' || q === 'max') {
    desired = maxCount;
  }
  return clamp(desired, 1, maxCount);
}

// ---------------------------------------------------------------------------
// Shared Procedural Alpine Golden Eagle Geometry & Materials Builder
// ---------------------------------------------------------------------------
function createEagleAssets(THREE) {
  const geometries = [];
  const materials = [];

  const trackGeo = (g) => {
    geometries.push(g);
    return g;
  };
  const trackMat = (m) => {
    materials.push(m);
    return m;
  };

  // Dark espresso / golden-brown PBR materials (zero shadow cost)
  const matBodyDark = trackMat(new THREE.MeshStandardMaterial({
    color: 0x2c1d13,
    roughness: 0.84,
    metalness: 0.04,
    side: THREE.DoubleSide,
  }));

  const matWarmBrown = trackMat(new THREE.MeshStandardMaterial({
    color: 0x5d3d22,
    roughness: 0.78,
    metalness: 0.05,
    side: THREE.DoubleSide,
  }));

  const matGoldenNape = trackMat(new THREE.MeshStandardMaterial({
    color: 0xc89b4b,
    roughness: 0.68,
    metalness: 0.08,
  }));

  const matBeak = trackMat(new THREE.MeshStandardMaterial({
    color: 0xd99e28,
    roughness: 0.42,
    metalness: 0.14,
  }));

  // --- Sculpted tapered fuselage along +Z (tail at -Z, chest at +Z) ---
  const bodyProfile = [
    new THREE.Vector2(0.004, -0.62), // tail root tip
    new THREE.Vector2(0.055, -0.44),
    new THREE.Vector2(0.105, -0.22),
    new THREE.Vector2(0.148, 0.02),
    new THREE.Vector2(0.162, 0.22),  // broad chest
    new THREE.Vector2(0.132, 0.39),
    new THREE.Vector2(0.082, 0.50),  // neck base
    new THREE.Vector2(0.004, 0.54),
  ];
  const bodyGeo = trackGeo(new THREE.LatheGeometry(bodyProfile, 10));
  bodyGeo.rotateX(Math.PI / 2);
  bodyGeo.scale(0.92, 0.72, 1.0); // slight aerodynamic dorsal-ventral flatten

  // --- Head ---
  const headGeo = trackGeo(new THREE.SphereGeometry(0.088, 9, 7));
  headGeo.scale(0.86, 0.80, 1.28);

  // --- Pale golden nape / crown hackle accent ---
  const napeGeo = trackGeo(new THREE.SphereGeometry(0.084, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.58));
  napeGeo.scale(0.94, 0.76, 1.38);

  // --- Hooked beak ---
  const beakGeo = trackGeo(new THREE.ConeGeometry(0.036, 0.155, 5));
  beakGeo.rotateX(Math.PI / 2 + 0.22); // point forward (+Z) and slightly down

  // --- Single wedge tail feather (fanned in a 7-feather arc) ---
  const tailShape = new THREE.Shape();
  tailShape.moveTo(-0.042, 0);
  tailShape.lineTo(0.042, 0);
  tailShape.lineTo(0.068, -0.58);
  tailShape.lineTo(0.0, -0.64);
  tailShape.lineTo(-0.068, -0.58);
  tailShape.closePath();
  const tailFeatherGeo = trackGeo(new THREE.ShapeGeometry(tailShape));
  tailFeatherGeo.rotateX(Math.PI / 2); // lie in XZ extending toward -Z

  // --- Basal warm-brown tail band ---
  const tailBandShape = new THREE.Shape();
  tailBandShape.moveTo(-0.038, 0);
  tailBandShape.lineTo(0.038, 0);
  tailBandShape.lineTo(0.056, -0.34);
  tailBandShape.lineTo(-0.056, -0.34);
  tailBandShape.closePath();
  const tailBandGeo = trackGeo(new THREE.ShapeGeometry(tailBandShape));
  tailBandGeo.rotateX(Math.PI / 2);

  // --- Inner wing (arm / secondary panel) for right side (+X), mirrored for left ---
  function makeInnerWingGeo(side) {
    const s = new THREE.Shape();
    s.moveTo(0.0, 0.22);
    s.lineTo(0.56 * side, 0.28);
    s.lineTo(1.06 * side, 0.22);
    s.lineTo(1.02 * side, -0.38);
    s.lineTo(0.52 * side, -0.34);
    s.lineTo(0.0, -0.26);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, {
      depth: 0.034,
      bevelEnabled: false,
    });
    g.rotateX(-Math.PI / 2); // lay flat in XZ; shape +Y maps to -Z, so flip Z
    g.scale(1, 1, -1);
    return trackGeo(g);
  }

  // --- Inner wing golden-brown covert accent strip ---
  function makeCovertGeo(side) {
    const s = new THREE.Shape();
    s.moveTo(0.02 * side, 0.21);
    s.lineTo(0.98 * side, 0.20);
    s.lineTo(0.96 * side, 0.01);
    s.lineTo(0.02 * side, 0.04);
    s.closePath();
    const g = new THREE.ShapeGeometry(s);
    g.rotateX(-Math.PI / 2);
    g.scale(1, 1, -1);
    return trackGeo(g);
  }

  // --- Outer wing (hand / primary panel) ---
  function makeOuterWingGeo(side) {
    const s = new THREE.Shape();
    s.moveTo(0.0, 0.22);
    s.lineTo(0.68 * side, 0.14);
    s.lineTo(0.76 * side, -0.28);
    s.lineTo(0.0, -0.38);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, {
      depth: 0.024,
      bevelEnabled: false,
    });
    g.rotateX(-Math.PI / 2);
    g.scale(1, 1, -1);
    return trackGeo(g);
  }

  // --- Fingered primary feather blade (shared by both wings) ---
  const primaryShape = new THREE.Shape();
  primaryShape.moveTo(0.0, 0.038);
  primaryShape.lineTo(0.46, 0.016);
  primaryShape.lineTo(0.56, 0.0);
  primaryShape.lineTo(0.46, -0.018);
  primaryShape.lineTo(0.0, -0.036);
  primaryShape.closePath();
  const primaryFeatherGeo = trackGeo(new THREE.ShapeGeometry(primaryShape));
  primaryFeatherGeo.rotateX(Math.PI / 2);

  return {
    geometries,
    materials,
    matBodyDark,
    matWarmBrown,
    matGoldenNape,
    matBeak,
    bodyGeo,
    headGeo,
    napeGeo,
    beakGeo,
    tailFeatherGeo,
    tailBandGeo,
    innerWingR: makeInnerWingGeo(1),
    innerWingL: makeInnerWingGeo(-1),
    covertR: makeCovertGeo(1),
    covertL: makeCovertGeo(-1),
    outerWingR: makeOuterWingGeo(1),
    outerWingL: makeOuterWingGeo(-1),
    primaryFeatherGeo,
  };
}

function disableShadows(obj) {
  obj.castShadow = false;
  obj.receiveShadow = false;
  return obj;
}

function buildEagleInstance(THREE, assets, name) {
  const root = new THREE.Group();
  root.name = name;
  root.rotation.order = 'YXZ';

  // Fuselage
  const body = disableShadows(new THREE.Mesh(assets.bodyGeo, assets.matBodyDark));
  root.add(body);

  // Subtle warm-brown breast shield
  const head = disableShadows(new THREE.Mesh(assets.headGeo, assets.matBodyDark));
  head.position.set(0, 0.052, 0.56);
  root.add(head);

  // Pale golden nape accent (classic golden eagle marker)
  const nape = disableShadows(new THREE.Mesh(assets.napeGeo, assets.matGoldenNape));
  nape.position.set(0, 0.068, 0.51);
  nape.rotation.x = -0.35;
  root.add(nape);

  // Hooked beak
  const beak = disableShadows(new THREE.Mesh(assets.beakGeo, assets.matBeak));
  beak.position.set(0, 0.042, 0.72);
  root.add(beak);

  // Fanned tail (7 overlapping feathers with warm-brown inner band)
  const tailGroup = new THREE.Group();
  tailGroup.position.set(0, 0.012, -0.54);
  const tailCount = 7;
  for (let i = 0; i < tailCount; i++) {
    const t = i / (tailCount - 1) - 0.5; // -0.5 .. +0.5
    const f = disableShadows(new THREE.Mesh(assets.tailFeatherGeo, assets.matBodyDark));
    f.rotation.y = t * 1.02;
    f.position.y = (0.25 - t * t) * 0.045; // subtle downward arch
    f.scale.set(1.0, 1.0, 1.0 - Math.abs(t) * 0.22);
    tailGroup.add(f);

    const band = disableShadows(new THREE.Mesh(assets.tailBandGeo, assets.matWarmBrown));
    band.rotation.y = f.rotation.y;
    band.position.y = f.position.y + 0.004;
    band.scale.set(1.0, 1.0, f.scale.z);
    tailGroup.add(band);
  }
  root.add(tailGroup);

  // Articulated Left & Right Wings
  function buildWing(side) {
    const pivot = new THREE.Group();
    pivot.name = side > 0 ? 'wingR' : 'wingL';
    pivot.position.set(0.145 * side, 0.036, 0.14);

    // Inner arm panel
    const inner = disableShadows(new THREE.Mesh(
      side > 0 ? assets.innerWingR : assets.innerWingL,
      assets.matBodyDark,
    ));
    pivot.add(inner);

    // Warm golden-brown upper covert highlight (visible from above/side)
    const covert = disableShadows(new THREE.Mesh(
      side > 0 ? assets.covertR : assets.covertL,
      assets.matWarmBrown,
    ));
    covert.position.y = 0.038;
    pivot.add(covert);

    // Outer hand panel angled slightly upward (soaring dihedral tip)
    const outerGroup = new THREE.Group();
    outerGroup.position.set(1.03 * side, 0.015, 0.0);
    outerGroup.rotation.z = 0.11 * side; // gentle upward bend at wrist

    const outer = disableShadows(new THREE.Mesh(
      side > 0 ? assets.outerWingR : assets.outerWingL,
      assets.matBodyDark,
    ));
    outerGroup.add(outer);

    // 6 fingered primary feather tips splayed outward & curled upward
    const fingerCount = 6;
    for (let i = 0; i < fingerCount; i++) {
      const f = i / (fingerCount - 1); // 0 (front) .. 1 (rear)
      const tip = disableShadows(new THREE.Mesh(assets.primaryFeatherGeo, assets.matBodyDark));
      const sweepAngle = 0.34 - f * 0.78; // fan forward to back
      tip.position.set(
        (0.62 + (1 - f) * 0.08) * side,
        0.018 + (1 - f) * 0.01,
        0.10 - f * 0.32,
      );
      if (side > 0) {
        tip.rotation.y = sweepAngle;
        tip.rotation.z = 0.18 + (1 - f) * 0.20;
      } else {
        tip.rotation.y = Math.PI - sweepAngle;
        tip.rotation.z = -(0.18 + (1 - f) * 0.20);
      }
      const lenScale = 0.76 + Math.sin(f * Math.PI) * 0.38;
      tip.scale.set(lenScale, 1.0, 0.92);
      outerGroup.add(tip);
    }

    pivot.add(outerGroup);
    return pivot;
  }

  const wingL = buildWing(-1);
  const wingR = buildWing(1);
  root.add(wingL);
  root.add(wingR);

  return { root, wingL, wingR };
}

// ---------------------------------------------------------------------------
// Public Factory: createAlpineBirds(THREE, options = {})
// ---------------------------------------------------------------------------
export function createAlpineBirds(THREE, options = {}) {
  const maxCount = clamp(
    typeof options.count === 'number' && options.count > 0 ? Math.floor(options.count) : 6,
    1,
    16,
  );
  const initialQuality = options.quality || 'high';
  const rng = createRng(typeof options.seed === 'number' ? options.seed : 20270101);
  const getTerrainHeight = typeof options.getTerrainHeight === 'function'
    ? options.getTerrainHeight
    : null;

  // Forward direction along valley track (+Z downhill in this game)
  const forwardSign = options.forwardSign === -1 ? -1 : 1;
  const aheadMin = typeof options.aheadMin === 'number' ? options.aheadMin : 65;
  const aheadMax = typeof options.aheadMax === 'number' ? options.aheadMax : 235;
  const behindRecycleDist = typeof options.behindRecycleDist === 'number' ? options.behindRecycleDist : 55;
  const farRecycleDist = typeof options.farRecycleDist === 'number' ? options.farRecycleDist : 320;
  const altitudeMin = typeof options.altitudeMin === 'number' ? options.altitudeMin : 35;
  const altitudeMax = typeof options.altitudeMax === 'number' ? options.altitudeMax : 95;
  const radiusMin = typeof options.radiusMin === 'number' ? options.radiusMin : 45;
  const radiusMax = typeof options.radiusMax === 'number' ? options.radiusMax : 130;

  const group = new THREE.Group();
  group.name = 'AlpineBirds';

  const assets = createEagleAssets(THREE);
  const birds = [];
  let activeCount = qualityToCount(initialQuality, maxCount);
  let internalTime = 0;
  let disposed = false;

  for (let i = 0; i < maxCount; i++) {
    const model = buildEagleInstance(THREE, assets, `AlpineEagle_${i}`);
    const scale = 0.88 + rng() * 0.36; // ~3.8m..5.3m wingspan for crisp sunset visibility
    model.root.scale.setScalar(scale);
    model.root.visible = i < activeCount;
    group.add(model.root);

    const frac = maxCount > 1 ? i / (maxCount - 1) : 0.5;
    const isFigure8 = (i % 3 === 1); // mix of graceful circles & figure-8 thermals
    const rx = radiusMin + (radiusMax - radiusMin) * (0.18 + rng() * 0.82);
    const rz = isFigure8 ? rx * (0.58 + rng() * 0.20) : rx * (0.86 + rng() * 0.24);
    const dir = (i % 2 === 0) ? 1 : -1;
    const altOffset = altitudeMin + (altitudeMax - altitudeMin) * frac + (rng() - 0.5) * 8;
    const initAhead = aheadMin + (aheadMax - aheadMin) * (i / maxCount) + (rng() - 0.5) * 20;
    const lateral = (i % 2 === 0 ? -1 : 1) * (10 + rng() * 42);

    birds.push({
      root: model.root,
      wingL: model.wingL,
      wingR: model.wingR,
      isFigure8,
      rx,
      rz,
      dir,
      // Comfortable soaring angular speed (~14–22 m/s tangential speed)
      omega: (0.14 + rng() * 0.11) * (85 / Math.max(45, rx)),
      phase: rng() * Math.PI * 2,
      altOffset: clamp(altOffset, altitudeMin, altitudeMax),
      bobAmp: 2.2 + rng() * 3.8,
      bobFreq: 0.22 + rng() * 0.18,
      bobPhase: rng() * Math.PI * 2,
      // Thermal anchor in world space
      anchorX: lateral,
      anchorY: clamp(altOffset, altitudeMin, altitudeMax),
      anchorZ: initAhead * forwardSign,
      targetAnchorY: clamp(altOffset, altitudeMin, altitudeMax),
      // Glide / wingbeat burst state machine
      glideDihedral: 0.10 + rng() * 0.06,
      isFlapping: false,
      flapTimer: 0,
      flapDuration: 0,
      flapBeatCount: 2,
      flapFreq: 2.4,
      flapAmp: 0.42,
      nextFlapCooldown: 2.5 + rng() * 6.0,
      // Smoothed orientation state
      currentRoll: 0,
      currentPitch: 0,
    });
  }

  function setQuality(quality) {
    activeCount = qualityToCount(quality, maxCount);
    for (let i = 0; i < birds.length; i++) {
      birds[i].root.visible = i < activeCount;
    }
  }

  function update(dt, cameraPos, timeSec) {
    if (disposed) return;

    const safeDt = (typeof dt === 'number' && dt > 0 && dt < 0.25) ? dt : 0.016;
    internalTime += safeDt;
    const t = (typeof timeSec === 'number' && Number.isFinite(timeSec)) ? timeSec : internalTime;

    const camX = cameraPos ? cameraPos.x : 0;
    const camY = cameraPos ? cameraPos.y : 0;
    const camZ = cameraPos ? cameraPos.z : 0;

    // Smooth vertical anchor tracking factor
    const yFollow = 1 - Math.exp(-safeDt * 0.85);
    const xFollow = 1 - Math.exp(-safeDt * 0.25);
    const angleFollow = 1 - Math.exp(-safeDt * 3.5);

    for (let i = 0; i < activeCount; i++) {
      const b = birds[i];

      // 1. Recycle distant thermal anchor smoothly ahead of camera along track
      const aheadDist = (b.anchorZ - camZ) * forwardSign;
      if (aheadDist < -behindRecycleDist || aheadDist > farRecycleDist) {
        const span = aheadMax - aheadMin;
        const slotOffset = ((i + 0.35) / activeCount) * span * 0.65;
        const jitter = Math.sin(t * 0.73 + i * 2.17) * span * 0.18;
        b.anchorZ = camZ + (aheadMin + slotOffset + jitter) * forwardSign;
        b.anchorX = camX + (i % 2 === 0 ? -1 : 1) * (12 + ((i * 19) % 38));
        const baseY = getTerrainHeight ? getTerrainHeight(b.anchorX, b.anchorZ) : camY;
        b.anchorY = baseY + b.altOffset;
        b.targetAnchorY = b.anchorY;
        // Shift phase smoothly so recycled bird enters gliding organically
        b.phase += 1.4;
      } else {
        // Gentle lateral centering toward valley corridor & altitude tracking
        const desiredY = (getTerrainHeight ? getTerrainHeight(b.anchorX, b.anchorZ) : camY) + b.altOffset;
        b.targetAnchorY = desiredY;
        b.anchorY += (b.targetAnchorY - b.anchorY) * yFollow;

        const dx = b.anchorX - camX;
        if (dx > 95 || dx < -95) {
          b.anchorX += (camX - b.anchorX) * xFollow;
        }
      }

      // 2. Analytical circular or figure-8 thermal position, velocity & curvature
      const theta = b.phase + t * b.omega * b.dir;
      let ox, oz, vx, vz, ax, az;

      if (b.isFigure8) {
        // Smooth figure-8 lemniscate-like Lissajous path (x = A sin(u), z = B sin(2u))
        const sinT = Math.sin(theta);
        const cosT = Math.cos(theta);
        const sin2T = Math.sin(2 * theta);
        const cos2T = Math.cos(2 * theta);
        const w = b.omega * b.dir;

        ox = b.rx * sinT;
        oz = b.rz * sin2T;

        vx = b.rx * cosT * w;
        vz = b.rz * 2 * cos2T * w;

        ax = -b.rx * sinT * w * w;
        az = -b.rz * 4 * sin2T * w * w;
      } else {
        // Smooth elliptical thermal circle
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const w = b.omega * b.dir;

        ox = b.rx * cosT;
        oz = b.rz * sinT;

        vx = -b.rx * sinT * w;
        vz = b.rz * cosT * w;

        ax = -b.rx * cosT * w * w;
        az = -b.rz * sinT * w * w;
      }

      // Gentle vertical thermal lift/sink bob
      const bobAngle = t * b.bobFreq + b.bobPhase;
      const oy = Math.sin(bobAngle) * b.bobAmp;
      const vy = Math.cos(bobAngle) * b.bobAmp * b.bobFreq;

      b.root.position.set(b.anchorX + ox, b.anchorY + oy, b.anchorZ + oz);

      // 3. Heading (yaw), inward bank (roll proportional to turn rate), & subtle pitch
      const horizSpeedSq = vx * vx + vz * vz;
      const horizSpeed = Math.sqrt(horizSpeedSq) || 1;
      const yaw = Math.atan2(vx, vz);

      // Signed turn rate: positive when turning left (-X relative to +Z forward)
      // matches Three.js +Z roll convention dipping left wing inward.
      const curvature = (vx * az - vz * ax) / (horizSpeedSq * horizSpeed + 1e-4);
      const targetRoll = clamp(curvature * 19.0, -0.58, 0.58);
      const targetPitch = clamp(-Math.atan2(vy, horizSpeed) * 0.7, -0.28, 0.28);

      b.currentRoll += (targetRoll - b.currentRoll) * angleFollow;
      b.currentPitch += (targetPitch - b.currentPitch) * angleFollow;

      b.root.rotation.y = yaw;
      b.root.rotation.x = b.currentPitch;
      b.root.rotation.z = b.currentRoll;

      // 4. Periodic brief burst of 2–3 wingbeats followed by long soaring glides
      let wingAngle = b.glideDihedral + Math.sin(t * 0.9 + b.bobPhase) * 0.018;

      if (b.isFlapping) {
        b.flapTimer += safeDt;
        const progress = b.flapTimer / b.flapDuration;
        if (progress >= 1.0) {
          b.isFlapping = false;
          // Long graceful soaring glide between flap bursts (4.5–11.5 s)
          b.nextFlapCooldown = 4.5 + ((Math.sin(t * 1.9 + i * 3.7) * 0.5 + 0.5) * 7.0);
        } else {
          // Smooth envelope fades flap burst in and out without snapping
          const env = Math.sin(progress * Math.PI);
          const stroke = Math.sin(b.flapTimer * b.flapFreq * Math.PI * 2);
          // Slightly sharper power downstroke than recovery upstroke
          const shaped = stroke < 0 ? stroke * 1.08 : stroke * 0.88;
          wingAngle = b.glideDihedral + shaped * b.flapAmp * env;
        }
      } else {
        b.nextFlapCooldown -= safeDt;
        if (b.nextFlapCooldown <= 0) {
          b.isFlapping = true;
          b.flapTimer = 0;
          b.flapBeatCount = 2 + ((Math.floor(t * 1.3 + i) & 1)); // 2 or 3 wingbeats
          b.flapFreq = 2.1 + ((i * 0.17) % 0.55);
          b.flapDuration = b.flapBeatCount / b.flapFreq;
          b.flapAmp = 0.38 + ((i * 0.07) % 0.12);
        }
      }

      // +rotation.z lifts right wing (+X) up; -rotation.z lifts left wing (-X) up
      b.wingR.rotation.z = wingAngle;
      b.wingL.rotation.z = -wingAngle;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    for (let i = group.children.length - 1; i >= 0; i--) {
      group.remove(group.children[i]);
    }
    birds.length = 0;

    for (let i = 0; i < assets.geometries.length; i++) {
      assets.geometries[i].dispose();
    }
    assets.geometries.length = 0;

    for (let i = 0; i < assets.materials.length; i++) {
      assets.materials[i].dispose();
    }
    assets.materials.length = 0;
  }

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
