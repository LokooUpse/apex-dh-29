// VisorSplatterSprites.js
// 100% offline, deterministic procedural offscreen sprite library for
// FPV MTB goggle visor mud, grit spray, refractive water droplets, and dust haze.

const MUD_WET_DARK = '#1a110a';
const MUD_WET_MID = '#26180f';
const MUD_WET_LIGHT = '#352317';

const MUD_DRY_MID = '#6e5946';
const MUD_DRY_LIGHT = '#856e59';
const MUD_DRY_CRUMB = '#a8927c';
const MUD_DRY_DARK = '#594737';

const DUST_COLORS = ['#9c7f62', '#b89c7e', '#6e5742'];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randRange(rng, min, max) {
  return min + (max - min) * rng();
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  return { canvas, ctx };
}

function setFilterSafe(ctx, filterValue) {
  try {
    if ('filter' in ctx) {
      ctx.filter = filterValue;
    }
  } catch {
    // Headless or legacy Canvas 2D fallback: layered alpha feather still applies.
  }
}

/**
 * Generates an organic torn soil clump contour in polar coordinates
 * around (cx, cy), returning an array of { x, y, angle, r }.
 */
function buildOrganicPolygon(rng, cx, cy, baseRadius, stretchX, stretchY, rotAngle, pointCount) {
  const pts = [];
  const p1 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;
  const p3 = rng() * Math.PI * 2;
  const p4 = rng() * Math.PI * 2;

  const a1 = randRange(rng, 0.14, 0.28);
  const a2 = randRange(rng, 0.08, 0.18);
  const a3 = randRange(rng, 0.04, 0.11);
  const a4 = randRange(rng, 0.02, 0.07);

  const cosR = Math.cos(rotAngle);
  const sinR = Math.sin(rotAngle);

  for (let i = 0; i < pointCount; i++) {
    const t = (i / pointCount) * Math.PI * 2;
    const harmonic =
      1 +
      a1 * Math.sin(2 * t + p1) +
      a2 * Math.sin(3 * t + p2) +
      a3 * Math.cos(5 * t + p3) +
      a4 * Math.sin(7 * t + p4);
    const tear = rng() < 0.16 ? randRange(rng, -0.14, 0.12) : randRange(rng, -0.05, 0.05);
    const r = Math.max(baseRadius * 0.42, baseRadius * (harmonic + tear));

    const lx = Math.cos(t) * r * stretchX;
    const ly = Math.sin(t) * r * stretchY;

    pts.push({
      x: cx + lx * cosR - ly * sinR,
      y: cy + lx * sinR + ly * cosR,
      angle: t + rotAngle,
      r,
    });
  }
  return pts;
}

/**
 * Traces a smooth closed curve through polygon vertices using quadratic midpoints.
 */
function traceSmoothClosedPath(ctx, pts) {
  const n = pts.length;
  if (n < 3) return;
  const firstMidX = (pts[n - 1].x + pts[0].x) * 0.5;
  const firstMidY = (pts[n - 1].y + pts[0].y) * 0.5;
  ctx.beginPath();
  ctx.moveTo(firstMidX, firstMidY);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const next = pts[(i + 1) % n];
    const midX = (p.x + next.x) * 0.5;
    const midY = (p.y + next.y) * 0.5;
    ctx.quadraticCurveTo(p.x, p.y, midX, midY);
  }
  ctx.closePath();
}

/**
 * Shared deterministic geometry descriptor for a matched wet/dry mud splatter pair.
 */
function buildMudGeometry(seed) {
  const rng = mulberry32(seed);
  const size = 256;
  const cx = size * 0.5;
  const cy = size * 0.5;
  const impactAngle = rng() * Math.PI * 2;
  const cosI = Math.cos(impactAngle);
  const sinI = Math.sin(impactAngle);

  // Asymmetric dirty-water halo smears along the impact vector.
  const halos = [
    {
      x: cx + cosI * randRange(rng, 2, 10),
      y: cy + sinI * randRange(rng, 2, 10),
      rx: randRange(rng, 58, 84),
      ry: randRange(rng, 40, 62),
      rot: impactAngle + randRange(rng, -0.25, 0.25),
      alpha: randRange(rng, 0.18, 0.22),
    },
    {
      x: cx + cosI * randRange(rng, 16, 36),
      y: cy + sinI * randRange(rng, 16, 36),
      rx: randRange(rng, 42, 66),
      ry: randRange(rng, 24, 42),
      rot: impactAngle + randRange(rng, -0.35, 0.35),
      alpha: randRange(rng, 0.12, 0.17),
    },
  ];

  // 4-7 irregular torn wet soil clumps.
  const clumpCount = 4 + Math.floor(rng() * 4);
  const clumps = [];
  for (let i = 0; i < clumpCount; i++) {
    const isPrimary = i === 0;
    const spread = isPrimary ? randRange(rng, 0, 12) : randRange(rng, 10, 46);
    const localAngle = impactAngle + (isPrimary ? rng() * Math.PI * 2 : randRange(rng, -1.65, 1.65));
    const x = cx + Math.cos(localAngle) * spread;
    const y = cy + Math.sin(localAngle) * spread;
    const baseRadius = isPrimary ? randRange(rng, 24, 38) : randRange(rng, 10, 25);
    const stretchX = randRange(rng, 0.85, 1.48);
    const stretchY = randRange(rng, 0.65, 1.08);
    const rot = impactAngle + randRange(rng, -0.7, 0.7);
    const pts = buildOrganicPolygon(rng, x, y, baseRadius, stretchX, stretchY, rot, 18 + Math.floor(rng() * 8));

    // Inner humus mottles for organic soil depth.
    const mottles = [];
    const mottleCount = 3 + Math.floor(rng() * 4);
    for (let m = 0; m < mottleCount; m++) {
      const ma = rng() * Math.PI * 2;
      const md = rng() * baseRadius * 0.55;
      mottles.push({
        x: x + Math.cos(ma) * md,
        y: y + Math.sin(ma) * md,
        r: randRange(rng, baseRadius * 0.22, baseRadius * 0.52),
        tone: Math.floor(rng() * 3),
        alpha: randRange(rng, 0.35, 0.65),
      });
    }

    // Crumbly dry rim grains sampled around the clump boundary.
    const crumbs = [];
    const crumbCount = 10 + Math.floor(rng() * 10);
    for (let c = 0; c < crumbCount; c++) {
      const vp = pts[Math.floor(rng() * pts.length)];
      const jitterR = randRange(rng, -2.5, 4.5);
      const ang = Math.atan2(vp.y - y, vp.x - x);
      crumbs.push({
        x: vp.x + Math.cos(ang) * jitterR,
        y: vp.y + Math.sin(ang) * jitterR,
        r: randRange(rng, 0.9, 2.8),
        alpha: randRange(rng, 0.32, 0.72),
      });
    }

    clumps.push({
      x,
      y,
      baseRadius,
      isThick: isPrimary || baseRadius >= 18,
      tone: Math.floor(rng() * 3),
      pts,
      mottles,
      crumbs,
    });
  }

  // 75-110 fine gritty sand/silt specks & elongated directional spray streaks.
  const speckCount = 75 + Math.floor(rng() * 36);
  const specks = [];
  for (let i = 0; i < speckCount; i++) {
    const inCone = rng() < 0.72;
    const angle = inCone
      ? impactAngle + (rng() - 0.5) * 1.45
      : impactAngle + (rng() - 0.5) * Math.PI * 2;
    const distNorm = Math.pow(rng(), 0.78);
    const dist = distNorm * (inCone ? 108 : 74);
    const x = cx + Math.cos(angle) * dist;
    const y = cy + Math.sin(angle) * dist;

    // Keep specks safely inside canvas margins.
    if (x < 6 || x > size - 6 || y < 6 || y > size - 6) continue;

    const isStreak = inCone && rng() < 0.38;
    const radius = randRange(rng, 0.7, 3.1) * (1 - distNorm * 0.45);
    const length = isStreak ? randRange(rng, 4.0, 15.5) * (0.55 + distNorm * 0.7) : radius * 2;
    const width = isStreak ? Math.max(0.65, radius * randRange(rng, 0.55, 0.95)) : radius * 2;

    specks.push({
      x,
      y,
      angle,
      isStreak,
      radius,
      length,
      width,
      tone: Math.floor(rng() * 3),
      alpha: randRange(rng, 0.28, 0.88) * (1 - distNorm * 0.32),
      wetTint: rng() < 0.3,
    });
  }

  return { size, impactAngle, halos, clumps, specks };
}

function drawMudWetRimMeniscus(ctx, clump) {
  if (!clump.isThick) return;
  const pts = clump.pts;
  const n = pts.length;
  // Upper-right warm-sunset light direction in canvas coordinates (+x right, -y up).
  const lightX = Math.cos(-Math.PI * 0.26);
  const lightY = Math.sin(-Math.PI * 0.26);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 0; i < n; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % n];
    const mx = (p0.x + p1.x) * 0.5;
    const my = (p0.y + p1.y) * 0.5;
    const nx = mx - clump.x;
    const ny = my - clump.y;
    const nLen = Math.hypot(nx, ny) || 1;
    const dot = (nx / nLen) * lightX + (ny / nLen) * lightY;

    // Razor-thin specular rim ONLY along the upper-right facing arc.
    if (dot <= 0.42) continue;
    const weight = clamp((dot - 0.42) / 0.58, 0, 1);
    const alpha = weight * weight * 0.46;

    // Slight inward pull so the meniscus sits naturally on the wet edge lip.
    const inset = 1.05;
    const x0 = p0.x - (nx / nLen) * inset;
    const y0 = p0.y - (ny / nLen) * inset;
    const x1 = p1.x - (nx / nLen) * inset;
    const y1 = p1.y - (ny / nLen) * inset;

    ctx.strokeStyle = `rgba(255, 224, 180, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 0.75 + weight * 0.85;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.restore();
}

function renderMudSprite(geom, isWet) {
  const { size, halos, clumps, specks } = geom;
  const { canvas, ctx } = createCanvas(size, size);
  const wetPalette = [MUD_WET_DARK, MUD_WET_MID, MUD_WET_LIGHT];
  const dryPalette = [MUD_DRY_DARK, MUD_DRY_MID, MUD_DRY_LIGHT];

  // 1) Soft translucent dirty-water (wet) or dusty silt (dry) halo smear.
  for (const h of halos) {
    ctx.save();
    ctx.translate(h.x, h.y);
    ctx.rotate(h.rot);
    ctx.scale(h.rx, h.ry);
    const grad = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1);
    if (isWet) {
      grad.addColorStop(0, `rgba(42, 28, 18, ${h.alpha.toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(42, 28, 18, ${(h.alpha * 0.48).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(42, 28, 18, 0)');
    } else {
      grad.addColorStop(0, `rgba(110, 89, 70, ${(h.alpha * 0.42).toFixed(3)})`);
      grad.addColorStop(0.6, `rgba(133, 110, 89, ${(h.alpha * 0.2).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(133, 110, 89, 0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 2) Macro bokeh outer feather pass for clumps (feels 2cm from goggle lens).
  ctx.save();
  setFilterSafe(ctx, 'blur(0.9px)');
  for (const clump of clumps) {
    traceSmoothClosedPath(ctx, clump.pts);
    ctx.fillStyle = isWet ? 'rgba(26, 17, 10, 0.56)' : 'rgba(133, 110, 89, 0.48)';
    ctx.fill();
  }
  ctx.restore();

  // 3) Clump bodies with internal organic soil mottling.
  for (const clump of clumps) {
    ctx.save();
    traceSmoothClosedPath(ctx, clump.pts);
    ctx.fillStyle = isWet ? wetPalette[clump.tone] : dryPalette[clump.tone];
    ctx.globalAlpha = isWet ? 0.92 : 0.88;
    ctx.fill();

    // Subtle organic mottling clipped inside the clump contour.
    ctx.clip();
    setFilterSafe(ctx, 'blur(0.6px)');
    for (const m of clump.mottles) {
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      ctx.fillStyle = isWet ? wetPalette[m.tone] : dryPalette[m.tone];
      ctx.globalAlpha = m.alpha;
      ctx.fill();
    }

    if (isWet) {
      // Very soft damp contact shading toward the lower-left underside.
      const shadeGrad = ctx.createLinearGradient(
        clump.x + clump.baseRadius,
        clump.y - clump.baseRadius,
        clump.x - clump.baseRadius,
        clump.y + clump.baseRadius
      );
      shadeGrad.addColorStop(0, 'rgba(53, 35, 23, 0.08)');
      shadeGrad.addColorStop(0.65, 'rgba(20, 12, 7, 0.16)');
      shadeGrad.addColorStop(1, 'rgba(12, 7, 4, 0.34)');
      ctx.fillStyle = shadeGrad;
      ctx.globalAlpha = 1;
      ctx.fillRect(
        clump.x - clump.baseRadius * 2,
        clump.y - clump.baseRadius * 2,
        clump.baseRadius * 4,
        clump.baseRadius * 4
      );
    } else {
      // Subtle matte dry powdery lift inside.
      ctx.fillStyle = 'rgba(168, 146, 124, 0.14)';
      ctx.globalAlpha = 1;
      ctx.fillRect(
        clump.x - clump.baseRadius * 2,
        clump.y - clump.baseRadius * 2,
        clump.baseRadius * 4,
        clump.baseRadius * 4
      );
    }
    ctx.restore();

    if (isWet) {
      drawMudWetRimMeniscus(ctx, clump);
    } else {
      // Crumbly lighter powdery edges for dried mud.
      ctx.save();
      for (const crumb of clump.crumbs) {
        ctx.beginPath();
        ctx.arc(crumb.x, crumb.y, crumb.r, 0, Math.PI * 2);
        ctx.fillStyle = MUD_DRY_CRUMB;
        ctx.globalAlpha = crumb.alpha;
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // 4) Fine gritty sand/silt specks and elongated directional spray streaks.
  ctx.save();
  setFilterSafe(ctx, 'blur(0.4px)');
  for (const s of specks) {
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(s.angle);
    ctx.globalAlpha = s.alpha;

    if (isWet && s.wetTint) {
      ctx.fillStyle = 'rgba(42, 28, 18, 0.55)';
    } else {
      ctx.fillStyle = isWet ? wetPalette[s.tone] : dryPalette[s.tone];
    }

    if (s.isStreak) {
      const grad = ctx.createLinearGradient(-s.length * 0.5, 0, s.length * 0.5, 0);
      grad.addColorStop(0, isWet ? 'rgba(38, 24, 15, 0.15)' : 'rgba(133, 110, 89, 0.12)');
      grad.addColorStop(0.6, isWet ? wetPalette[s.tone] : dryPalette[s.tone]);
      grad.addColorStop(1, isWet ? 'rgba(26, 17, 10, 0.08)' : 'rgba(168, 146, 124, 0.10)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(0, 0, s.length * 0.5, s.width * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, s.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.restore();

  return canvas;
}

/**
 * Draws a physically-inspired ~90% transparent refractive water droplet
 * on clear goggle glass: faint cool-clear body, dark upper meniscus,
 * luminous inverted warm lower caustic glow, soft lower shadow, and tiny pinpoint catchlight.
 */
function drawWaterDroplet(ctx, rng, cx, cy, rx, ry, rotAngle) {
  const rAvg = (rx + ry) * 0.5;
  const pointCount = rAvg >= 12 ? 22 : 16;
  const pts = [];
  const p1 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;

  for (let i = 0; i < pointCount; i++) {
    const t = (i / pointCount) * Math.PI * 2;
    // Slight natural gravity flatten on lower edge and tiny surface-tension irregularity.
    const gravityBulge = 1 + 0.06 * Math.sin(t);
    const wobble = 1 + 0.05 * Math.sin(2 * t + p1) + 0.03 * Math.cos(3 * t + p2);
    pts.push({
      x: cx + Math.cos(t + rotAngle) * rx * gravityBulge * wobble,
      y: cy + Math.sin(t + rotAngle) * ry * gravityBulge * wobble,
    });
  }

  // 1) Super soft delicate lower shadow beneath the bead.
  ctx.save();
  const shadowGrad = ctx.createRadialGradient(
    cx - rAvg * 0.06,
    cy + ry * 0.42,
    rAvg * 0.1,
    cx - rAvg * 0.04,
    cy + ry * 0.46,
    Math.max(rx, ry) * 1.18
  );
  shadowGrad.addColorStop(0, 'rgba(10, 14, 22, 0.28)');
  shadowGrad.addColorStop(0.58, 'rgba(10, 14, 22, 0.12)');
  shadowGrad.addColorStop(1, 'rgba(10, 14, 22, 0)');
  ctx.fillStyle = shadowGrad;
  ctx.beginPath();
  ctx.ellipse(cx - rAvg * 0.05, cy + ry * 0.34, rx * 1.08, ry * 1.04, rotAngle, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Clip interior optical passes to the exact droplet silhouette.
  ctx.save();
  traceSmoothClosedPath(ctx, pts);

  // 2) Very faint cool-clear interior (90% transparent refractive glass bead).
  const bodyGrad = ctx.createRadialGradient(
    cx - rx * 0.08,
    cy + ry * 0.12,
    rAvg * 0.05,
    cx,
    cy,
    Math.max(rx, ry) * 1.05
  );
  bodyGrad.addColorStop(0, 'rgba(220, 236, 252, 0.03)');
  bodyGrad.addColorStop(0.7, 'rgba(220, 236, 252, 0.08)');
  bodyGrad.addColorStop(1, 'rgba(180, 206, 230, 0.14)');
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  ctx.clip();

  // 3) Bright luminous inverted lower caustic glow (warm refracted sunset light).
  const causticX = cx - rx * 0.12;
  const causticY = cy + ry * 0.42;
  const causticGrad = ctx.createRadialGradient(
    causticX,
    causticY,
    rAvg * 0.04,
    causticX,
    causticY,
    Math.max(rx, ry) * 0.72
  );
  causticGrad.addColorStop(0, 'rgba(255, 238, 212, 0.62)');
  causticGrad.addColorStop(0.45, 'rgba(255, 232, 200, 0.30)');
  causticGrad.addColorStop(1, 'rgba(255, 238, 212, 0)');
  ctx.fillStyle = causticGrad;
  ctx.beginPath();
  ctx.ellipse(causticX, causticY + ry * 0.08, rx * 0.74, ry * 0.46, rotAngle * 0.5, 0, Math.PI * 2);
  ctx.fill();

  // 4) Subtle dark upper meniscus inner lip.
  const upperGrad = ctx.createLinearGradient(cx, cy - ry, cx, cy + ry * 0.15);
  upperGrad.addColorStop(0, 'rgba(15, 22, 34, 0.42)');
  upperGrad.addColorStop(0.32, 'rgba(15, 22, 34, 0.14)');
  upperGrad.addColorStop(1, 'rgba(15, 22, 34, 0)');
  ctx.fillStyle = upperGrad;
  ctx.fillRect(cx - rx * 1.4, cy - ry * 1.4, rx * 2.8, ry * 2.8);

  // 5) Crisp thin upper meniscus contour stroke.
  traceSmoothClosedPath(ctx, pts);
  const rimGrad = ctx.createLinearGradient(cx + rx * 0.3, cy - ry, cx - rx * 0.3, cy + ry);
  rimGrad.addColorStop(0, 'rgba(15, 22, 34, 0.42)');
  rimGrad.addColorStop(0.5, 'rgba(15, 22, 34, 0.16)');
  rimGrad.addColorStop(1, 'rgba(255, 238, 212, 0.34)');
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = clamp(rAvg * 0.09, 0.7, 2.2);
  ctx.stroke();

  // 6) Tiny crisp pinpoint warm-sunset specular catchlight (upper-right).
  const specX = cx + rx * 0.31;
  const specY = cy - ry * 0.33;
  const specR = clamp(rAvg * 0.11, 0.75, 3.2);
  const specGrad = ctx.createRadialGradient(specX, specY, 0, specX, specY, specR * 1.45);
  specGrad.addColorStop(0, 'rgba(255, 248, 235, 0.88)');
  specGrad.addColorStop(0.55, 'rgba(255, 248, 235, 0.52)');
  specGrad.addColorStop(1, 'rgba(255, 248, 235, 0)');
  ctx.fillStyle = specGrad;
  ctx.beginPath();
  ctx.ellipse(specX, specY, specR * 1.25, specR * 0.85, -0.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function bakeWaterDropSprite(seed) {
  const rng = mulberry32(seed);
  const size = 128;
  const { canvas, ctx } = createCanvas(size, size);
  const cx = size * 0.5 + randRange(rng, -5, 5);
  const cy = size * 0.48 + randRange(rng, -5, 5);
  const rx = randRange(rng, 22, 36);
  const ry = rx * randRange(rng, 0.88, 1.18);
  const rotAngle = randRange(rng, -0.22, 0.22);

  drawWaterDroplet(ctx, rng, cx, cy, rx, ry, rotAngle);

  // Occasionally add 1-2 tiny satellite droplets near the main bead.
  const satCount = rng() < 0.7 ? 1 + Math.floor(rng() * 2) : 0;
  for (let i = 0; i < satCount; i++) {
    const ang = rng() * Math.PI * 2;
    const dist = Math.max(rx, ry) + randRange(rng, 8, 17);
    const sr = randRange(rng, 3.2, 6.2);
    const sx = cx + Math.cos(ang) * dist;
    const sy = cy + Math.sin(ang) * dist;
    if (sx > sr + 4 && sx < size - sr - 4 && sy > sr + 4 && sy < size - sr - 4) {
      drawWaterDroplet(ctx, rng, sx, sy, sr, sr * randRange(rng, 0.9, 1.14), randRange(rng, -0.2, 0.2));
    }
  }

  return canvas;
}

function bakeMicroBeadSprite(seed) {
  const rng = mulberry32(seed);
  const size = 96;
  const { canvas, ctx } = createCanvas(size, size);
  const cx = size * 0.5;
  const cy = size * 0.5;
  const count = 6 + Math.floor(rng() * 7); // 6-12 droplets
  const placed = [];

  for (let i = 0; i < count; i++) {
    const r = randRange(rng, 3, 9);
    let x = cx;
    let y = cy;
    let ok = false;

    for (let attempt = 0; attempt < 22; attempt++) {
      const ang = rng() * Math.PI * 2;
      const dist = Math.pow(rng(), 0.72) * (size * 0.36 - r * 0.4);
      x = cx + Math.cos(ang) * dist;
      y = cy + Math.sin(ang) * dist;
      ok = true;
      for (const p of placed) {
        if (Math.hypot(x - p.x, y - p.y) < (r + p.r) * 0.88) {
          ok = false;
          break;
        }
      }
      if (ok) break;
    }

    if (ok) {
      placed.push({ x, y, r });
      drawWaterDroplet(ctx, rng, x, y, r, r * randRange(rng, 0.88, 1.14), randRange(rng, -0.2, 0.2));
    }
  }

  return canvas;
}

function bakeDustClusterSprite(seed) {
  const rng = mulberry32(seed);
  const size = 192;
  const { canvas, ctx } = createCanvas(size, size);
  const cx = size * 0.5;
  const cy = size * 0.5;

  // Delicate powdery alpine silt haze puffs.
  const puffCount = 4 + Math.floor(rng() * 3);
  for (let i = 0; i < puffCount; i++) {
    const ang = rng() * Math.PI * 2;
    const dist = randRange(rng, 4, 34);
    const px = cx + Math.cos(ang) * dist;
    const py = cy + Math.sin(ang) * dist;
    const r = randRange(rng, 38, 66);
    const grad = ctx.createRadialGradient(px, py, 2, px, py, r);
    const alpha = randRange(rng, 0.06, 0.12);
    if (i % 2 === 0) {
      grad.addColorStop(0, `rgba(184, 156, 126, ${alpha.toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(156, 127, 98, ${(alpha * 0.45).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(156, 127, 98, 0)');
    } else {
      grad.addColorStop(0, `rgba(156, 127, 98, ${alpha.toFixed(3)})`);
      grad.addColorStop(0.6, `rgba(110, 87, 66, ${(alpha * 0.4).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(110, 87, 66, 0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 90-130 ultra-fine sunlit ochre dust grains.
  const grainCount = 90 + Math.floor(rng() * 41);
  ctx.save();
  setFilterSafe(ctx, 'blur(0.25px)');
  for (let i = 0; i < grainCount; i++) {
    const ang = rng() * Math.PI * 2;
    const distNorm = Math.pow(rng(), 0.72);
    const dist = distNorm * (size * 0.44);
    const x = cx + Math.cos(ang) * dist;
    const y = cy + Math.sin(ang) * dist;
    const r = randRange(rng, 0.55, 1.85) * (1 - distNorm * 0.25);
    const alpha = randRange(rng, 0.18, 0.62) * (1 - distNorm * 0.35);

    ctx.fillStyle = DUST_COLORS[Math.floor(rng() * DUST_COLORS.length)];
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  return canvas;
}

/**
 * Builds a deterministic, 100% offline procedural sprite library for FPV MTB goggle visor VFX.
 * Safe in non-DOM environments (returns empty arrays if `document` is undefined).
 *
 * @param {number} [seed=202705]
 * @returns {{
 *   mudPairs: Array<{ wet: HTMLCanvasElement, dry: HTMLCanvasElement }>,
 *   waterDrops: Array<HTMLCanvasElement>,
 *   microBeads: Array<HTMLCanvasElement>,
 *   dustClusters: Array<HTMLCanvasElement>
 * }}
 */
export function buildVisorSpriteLibrary(seed = 202705) {
  if (typeof document === 'undefined') {
    return {
      mudPairs: [],
      waterDrops: [],
      microBeads: [],
      dustClusters: [],
    };
  }

  const baseSeed = seed >>> 0;

  const mudPairs = new Array(8);
  for (let i = 0; i < 8; i++) {
    const geom = buildMudGeometry((baseSeed + i * 1013 + 17) >>> 0);
    mudPairs[i] = {
      wet: renderMudSprite(geom, true),
      dry: renderMudSprite(geom, false),
    };
  }

  const waterDrops = new Array(6);
  for (let i = 0; i < 6; i++) {
    waterDrops[i] = bakeWaterDropSprite((baseSeed + 9001 + i * 1307) >>> 0);
  }

  const microBeads = new Array(4);
  for (let i = 0; i < 4; i++) {
    microBeads[i] = bakeMicroBeadSprite((baseSeed + 17011 + i * 1619) >>> 0);
  }

  const dustClusters = new Array(4);
  for (let i = 0; i < 4; i++) {
    dustClusters[i] = bakeDustClusterSprite((baseSeed + 25013 + i * 1999) >>> 0);
  }

  return {
    mudPairs,
    waterDrops,
    microBeads,
    dustClusters,
  };
}
