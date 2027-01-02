/**
 * APEX DH-29 — Rider V3 Modular Torso, Jersey & Armor Module
 * Export: buildRiderTorso(THREE, opts = {})
 *
 * Coordinate system: Y-up, +Z forward, +X rider left, -X rider right (meters).
 * Added as a child of bodyPivot at baseBodyPos = (0, 1.04, -0.27).
 * Zero external assets/CDNs — 100% procedural Three.js geometry + 1024x1024 PBR canvas textures.
 */

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

function makeCanvas(w, h) {
  if (typeof document !== 'undefined' && document.createElement) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  return null;
}

function configureTexture(THREE, canvas, isSRGB, repeatX = 1, repeatY = 1, aniso = 8) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = repeatX > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeatY > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = aniso;
  if ('colorSpace' in tex) {
    tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  } else if (isSRGB && 'encoding' in tex && THREE.sRGBEncoding) {
    tex.encoding = THREE.sRGBEncoding;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Deterministic smooth 2D hash noise for subtle fabric weave variation & micro wrinkles
 */
function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Shared 3D cloth wrinkle evaluation so geometry displacement and texture AO agree.
 * @param {number} u  0..1 (0=right seam, 0.25=front center, 0.5=left seam, 0.75=back center)
 * @param {number} v  0..1 (0=bottom hem, 1=collar)
 */
function evalClothWrinkle(u, v) {
  const theta = u * Math.PI * 2;
  // Side proximity: 1 at right/left seams (theta=0, pi), 0 at front/back center
  const sideMask = Math.pow(Math.cos(theta), 2);
  // Lower torso drape & waist bunching
  const hemWeight = Math.exp(-Math.pow((v - 0.14) / 0.16, 2));
  const waistWeight = Math.exp(-Math.pow((v - 0.36) / 0.18, 2));
  const ribWeight = Math.exp(-Math.pow((v - 0.54) / 0.14, 2));
  // Diagonal fabric creases radiating downward from chest/ribs toward side seams
  const diagL = Math.sin((theta - Math.PI * 0.5) * 7.0 + v * 20.0);
  const diagR = Math.sin((theta - Math.PI * 0.5) * 7.0 - v * 18.0);
  const waistFold = Math.sin(v * 34.0 + Math.sin(theta * 3.0) * 1.4);
  const hemDrape = Math.sin(theta * 10.0 + 0.6) * 0.55 + Math.cos(theta * 6.0 - 0.3) * 0.45;
  // Subtle micro-ripple under arms
  const underarmMask = sideMask * Math.exp(-Math.pow((v - 0.72) / 0.12, 2));
  const underarmCrease = Math.sin(v * 48.0 + theta * 2.0);

  return (
    hemWeight * hemDrape * 0.0052 +
    waistWeight * sideMask * waistFold * 0.0044 +
    ribWeight * (diagL * 0.55 + diagR * 0.45) * 0.0024 +
    underarmMask * underarmCrease * 0.0028
  );
}

/**
 * Generates 1024x1024 procedural micro-mesh DH jersey PBR textures (albedo, bump, roughness).
 * Drawing coordinates are authored in a 2048x2048 reference space and scaled via ctx.scale().
 * UV Layout (seam at rider RIGHT side, -X):
 *   u in [0.00, 0.50] -> FRONT chest (+Z), centered at u = 0.25 (x = 512 in ref space), reads LEFT-TO-RIGHT.
 *   u in [0.50, 1.00] -> BACK (-Z), centered at u = 0.75 (x = 1536 in ref space), reads LEFT-TO-RIGHT.
 *   v = 0 (canvas bottom y = 2048 in ref space) -> hem
 *   v = 1 (canvas top y = 0) -> collar
 */
function createJerseyTextureSet(THREE) {
  const SIZE = 1024;
  const REF_SIZE = 2048;
  const SCALE = SIZE / REF_SIZE;
  const albedoCanvas = makeCanvas(SIZE, SIZE);
  const bumpCanvas = makeCanvas(SIZE, SIZE);
  const roughCanvas = makeCanvas(SIZE, SIZE);

  if (!albedoCanvas || !bumpCanvas || !roughCanvas) {
    return { albedo: null, bumpMap: null, roughnessMap: null };
  }

  const aCtx = albedoCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');

  // Scale all drawing operations proportionally from 2048 reference coordinates to SIZE
  aCtx.save();
  bCtx.save();
  rCtx.save();
  aCtx.scale(SCALE, SCALE);
  bCtx.scale(SCALE, SCALE);
  rCtx.scale(SCALE, SCALE);

  // --- Base fills ---
  // Matte obsidian charcoal jersey base (#2d333f lifted for v53.2 shadow legibility)
  aCtx.fillStyle = '#2d333f';
  aCtx.fillRect(0, 0, REF_SIZE, REF_SIZE);

  // Neutral mid bump
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, REF_SIZE, REF_SIZE);

  // High matte roughness (~0.86 => 219) for breathable athletic polyester
  rCtx.fillStyle = 'rgb(219, 219, 219)';
  rCtx.fillRect(0, 0, REF_SIZE, REF_SIZE);

  // --- Procedural micro-perforated jacquard knit pattern ---
  // Draw dense fine diamond/hex knit pores via tileable pattern canvas
  const tile = makeCanvas(32, 32);
  const tCtx = tile.getContext('2d');
  tCtx.fillStyle = 'rgba(255,255,255,0.035)';
  tCtx.fillRect(0, 0, 32, 32);
  tCtx.fillStyle = 'rgba(0,0,0,0.22)';
  for (let py = 0; py < 32; py += 8) {
    const offset = ((py / 8) % 2) * 4;
    for (let px = 0; px < 32; px += 8) {
      tCtx.beginPath();
      tCtx.ellipse((px + offset) % 32, py + 2, 1.5, 2.2, 0, 0, Math.PI * 2);
      tCtx.fill();
    }
  }
  const knitPattern = aCtx.createPattern(tile, 'repeat');
  aCtx.fillStyle = knitPattern;
  aCtx.fillRect(0, 0, REF_SIZE, REF_SIZE);

  // Bump tile for jacquard weave
  const bTile = makeCanvas(32, 32);
  const btCtx = bTile.getContext('2d');
  btCtx.fillStyle = '#8c8c8c';
  btCtx.fillRect(0, 0, 32, 32);
  btCtx.fillStyle = '#525252';
  for (let py = 0; py < 32; py += 8) {
    const offset = ((py / 8) % 2) * 4;
    for (let px = 0; px < 32; px += 8) {
      btCtx.beginPath();
      btCtx.ellipse((px + offset) % 32, py + 2, 1.6, 2.3, 0, 0, Math.PI * 2);
      btCtx.fill();
    }
  }
  bCtx.fillStyle = bCtx.createPattern(bTile, 'repeat');
  bCtx.fillRect(0, 0, REF_SIZE, REF_SIZE);

  // --- Side breathability mesh panels (centered around right seam x=0/2048 & left seam x=1024) ---
  const drawSideMeshPanel = (cx) => {
    aCtx.save();
    const grad = aCtx.createLinearGradient(cx - 190, 0, cx + 190, 0);
    grad.addColorStop(0, 'rgba(10, 12, 16, 0)');
    grad.addColorStop(0.2, 'rgba(34, 38, 46, 0.88)');
    grad.addColorStop(0.8, 'rgba(34, 38, 46, 0.88)');
    grad.addColorStop(1, 'rgba(10, 12, 16, 0)');
    aCtx.fillStyle = grad;
    aCtx.fillRect(cx - 190, 360, 380, 1620);

    // Larger athletic side-vent perforations
    aCtx.fillStyle = 'rgba(0, 0, 0, 0.50)';
    bCtx.fillStyle = '#383838';
    for (let y = 420; y < 1940; y += 16) {
      const off = ((y / 16) % 2) * 8;
      for (let x = cx - 140; x <= cx + 140; x += 16) {
        const px = ((x + off) % REF_SIZE + REF_SIZE) % REF_SIZE;
        const fade = 1 - Math.abs(x - cx) / 155;
        if (fade > 0.15) {
          aCtx.beginPath();
          aCtx.arc(px, y, 2.2 * fade, 0, Math.PI * 2);
          aCtx.fill();
          bCtx.beginPath();
          bCtx.arc(px, y, 2.5 * fade, 0, Math.PI * 2);
          bCtx.fill();
        }
      }
    }
    aCtx.restore();
  };
  drawSideMeshPanel(1024); // Left side seam
  drawSideMeshPanel(0);    // Right side seam wrap A
  drawSideMeshPanel(2048); // Right side seam wrap B

  // --- Brushed titanium upper chest & back yoke (#e4e8f0) ---
  const drawBrushedTitaniumYoke = (ctx, isAlbedo) => {
    ctx.save();
    // Front yoke (centered at x = 512)
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(1024, 0);
    ctx.lineTo(1024, 540);
    ctx.lineTo(860, 720);
    ctx.lineTo(660, 620);
    ctx.lineTo(512, 685);
    ctx.lineTo(364, 620);
    ctx.lineTo(164, 720);
    ctx.lineTo(0, 540);
    ctx.closePath();

    // Back yoke (centered at x = 1536)
    ctx.moveTo(1024, 0);
    ctx.lineTo(2048, 0);
    ctx.lineTo(2048, 540);
    ctx.lineTo(1890, 680);
    ctx.lineTo(1690, 580);
    ctx.lineTo(1536, 635);
    ctx.lineTo(1382, 580);
    ctx.lineTo(1182, 680);
    ctx.lineTo(1024, 540);
    ctx.closePath();

    if (isAlbedo) {
      const grad = ctx.createLinearGradient(0, 0, 0, 720);
      grad.addColorStop(0.0, '#eff2f7');
      grad.addColorStop(0.55, '#e4e8f0');
      grad.addColorStop(1.0, '#c8cfdb');
      ctx.fillStyle = grad;
      ctx.fill();

      // Subtle brushed metallic horizontal micro-streaks
      ctx.clip();
      for (let i = 0; i < 650; i++) {
        const y = Math.floor(hash2(i, 1.3) * 740);
        const alpha = 0.02 + hash2(i, 7.1) * 0.045;
        ctx.fillStyle = hash2(i, 3.7) > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(20,24,34,${alpha})`;
        ctx.fillRect(0, y, REF_SIZE, 1 + (i % 2));
      }
      // Re-apply subtle knit overlay on yoke
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = knitPattern;
      ctx.fillRect(0, 0, REF_SIZE, 740);
      ctx.globalAlpha = 1.0;
    } else {
      ctx.fillStyle = 'rgb(142, 142, 142)'; // Satin-matte screenprint/sublimation (~0.56)
      ctx.fill();
    }
    ctx.restore();
  };
  drawBrushedTitaniumYoke(aCtx, true);
  drawBrushedTitaniumYoke(rCtx, false);

  // Dark charcoal divider piping along yoke bottom edge
  const strokeYokeEdge = (ctx, color, width) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'miter';
    ctx.beginPath();
    // Front edge
    ctx.moveTo(0, 540);
    ctx.lineTo(164, 720);
    ctx.lineTo(364, 620);
    ctx.lineTo(512, 685);
    ctx.lineTo(660, 620);
    ctx.lineTo(860, 720);
    ctx.lineTo(1024, 540);
    // Back edge
    ctx.lineTo(1182, 680);
    ctx.lineTo(1382, 580);
    ctx.lineTo(1536, 635);
    ctx.lineTo(1690, 580);
    ctx.lineTo(1890, 680);
    ctx.lineTo(2048, 540);
    ctx.stroke();
    ctx.restore();
  };
  strokeYokeEdge(aCtx, '#1c202a', 20);
  strokeYokeEdge(aCtx, '#0b0d12', 6);
  strokeYokeEdge(bCtx, '#bcbcbc', 14);
  strokeYokeEdge(bCtx, '#404040', 4);

  // --- Dynamic angular #ff4d8d electric-rose speed slashes ---
  const drawSlashes = (ctx, color, isRough) => {
    ctx.save();
    ctx.fillStyle = isRough ? 'rgb(122, 122, 122)' : color;

    // Front right-to-center rising slash
    ctx.beginPath();
    ctx.moveTo(75, 1180);
    ctx.lineTo(445, 760);
    ctx.lineTo(495, 760);
    ctx.lineTo(135, 1180);
    ctx.closePath();
    ctx.fill();

    // Front secondary thin accent slash
    ctx.beginPath();
    ctx.moveTo(155, 1215);
    ctx.lineTo(525, 795);
    ctx.lineTo(548, 795);
    ctx.lineTo(180, 1215);
    ctx.closePath();
    ctx.fill();

    // Front left mirrored sharp slash
    ctx.beginPath();
    ctx.moveTo(950, 1180);
    ctx.lineTo(580, 760);
    ctx.lineTo(530, 760);
    ctx.lineTo(890, 1180);
    ctx.closePath();
    ctx.fill();

    // Front subtle lower diagonal speed blocks
    ctx.beginPath();
    ctx.moveTo(210, 1740);
    ctx.lineTo(395, 1520);
    ctx.lineTo(432, 1520);
    ctx.lineTo(247, 1740);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(814, 1740);
    ctx.lineTo(629, 1520);
    ctx.lineTo(592, 1520);
    ctx.lineTo(777, 1740);
    ctx.closePath();
    ctx.fill();

    // Back dynamic chevron speed slashes under the "29"
    ctx.beginPath();
    ctx.moveTo(1180, 1525);
    ctx.lineTo(1536, 1380);
    ctx.lineTo(1892, 1525);
    ctx.lineTo(1892, 1575);
    ctx.lineTo(1536, 1430);
    ctx.lineTo(1180, 1575);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(1280, 1615);
    ctx.lineTo(1536, 1510);
    ctx.lineTo(1792, 1615);
    ctx.lineTo(1792, 1638);
    ctx.lineTo(1536, 1533);
    ctx.lineTo(1280, 1638);
    ctx.closePath();
    ctx.fill();

    // Upper yoke hairline electric-rose accent flanking collar
    ctx.beginPath();
    ctx.moveTo(164, 720);
    ctx.lineTo(364, 620);
    ctx.lineTo(372, 636);
    ctx.lineTo(164, 740);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(860, 720);
    ctx.lineTo(660, 620);
    ctx.lineTo(652, 636);
    ctx.lineTo(860, 740);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  };
  drawSlashes(aCtx, '#ff4d8d', false);
  drawSlashes(rCtx, '#ff4d8d', true);
  // Subtle bump lift on slashes
  drawSlashes(bCtx, '#989898', false);

  // Subtle dark slate secondary geometric speed panels
  aCtx.save();
  aCtx.fillStyle = '#2a303c';
  aCtx.beginPath();
  aCtx.moveTo(100, 1550);
  aCtx.lineTo(420, 1180);
  aCtx.lineTo(604, 1180);
  aCtx.lineTo(924, 1550);
  aCtx.lineTo(924, 1620);
  aCtx.lineTo(590, 1235);
  aCtx.lineTo(434, 1235);
  aCtx.lineTo(100, 1620);
  aCtx.closePath();
  aCtx.fill();
  aCtx.restore();

  // --- Raglan shoulder seam lines (dashed top-stitching) ---
  const drawStitchSeam = (points, dash = [12, 9]) => {
    [aCtx, bCtx].forEach((ctx, idx) => {
      ctx.save();
      // Seam trench
      ctx.strokeStyle = idx === 0 ? 'rgba(0,0,0,0.65)' : '#3d3d3d';
      ctx.lineWidth = 7;
      ctx.beginPath();
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
      ctx.stroke();
      // Top stitch thread
      ctx.strokeStyle = idx === 0 ? 'rgba(220,226,238,0.42)' : '#c8c8c8';
      ctx.lineWidth = 2.5;
      ctx.setLineDash(dash);
      ctx.beginPath();
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
      ctx.stroke();
      ctx.restore();
    });
  };

  // Front raglan seams curving from collar toward armpits
  drawStitchSeam([[360, 40], [260, 260], [120, 490], [20, 690]]);
  drawStitchSeam([[664, 40], [764, 260], [904, 490], [1004, 690]]);
  // Back raglan seams
  drawStitchSeam([[1384, 40], [1284, 260], [1144, 490], [1044, 690]]);
  drawStitchSeam([[1688, 40], [1788, 260], [1928, 490], [2028, 690]]);
  // Vertical side seams
  drawStitchSeam([[1024, 540], [1024, 2000]], [10, 8]);
  drawStitchSeam([[6, 540], [6, 2000]], [10, 8]);
  drawStitchSeam([[2042, 540], [2042, 2000]], [10, 8]);
  // Double-needle bottom hem stitching
  drawStitchSeam([[0, 1965], [2048, 1965]], [10, 6]);
  drawStitchSeam([[0, 1982], [2048, 1982]], [10, 6]);

  // --- Front Chest Typography (centered at x = 512, reads LEFT-TO-RIGHT) ---
  aCtx.save();
  aCtx.textAlign = 'center';
  aCtx.textBaseline = 'middle';

  // Upper titanium yoke brand wordmark: APEX
  aCtx.font = '900 132px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  aCtx.fillStyle = '#0f1218';
  aCtx.fillText('APEX', 512, 465);
  // Crisp thin electric-rose underline bar under APEX
  aCtx.fillStyle = '#ff4d8d';
  aCtx.fillRect(365, 535, 294, 12);

  // Small technical header mark
  aCtx.font = '700 28px "Helvetica Neue", Arial, sans-serif';
  aCtx.fillStyle = '#384152';
  aCtx.fillText('WORLD CUP DH  •  FACTORY TEAM', 512, 578);

  // Main chest bold graphic: DH-29
  aCtx.font = '900 168px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  aCtx.fillStyle = '#e8ecf4';
  aCtx.strokeStyle = '#ff4d8d';
  aCtx.lineWidth = 6;
  aCtx.strokeText('DH-29', 512, 975);
  aCtx.fillText('DH-29', 512, 975);

  // Subtle chest technical callouts
  aCtx.font = '700 32px "Helvetica Neue", Arial, sans-serif';
  aCtx.fillStyle = '#ff4d8d';
  aCtx.fillText('CARBON CHASSIS  //  PRO RACE FIT', 512, 1085);

  // Lower hem subtle woven authenticity label (front left hem)
  aCtx.fillStyle = '#e4e8f0';
  aCtx.fillRect(735, 1855, 140, 58);
  aCtx.fillStyle = '#12141a';
  aCtx.font = '800 20px "Helvetica Neue", Arial, sans-serif';
  aCtx.fillText('APEX // 29', 805, 1885);

  // Matching print roughness & subtle raised ink bump on chest text
  rCtx.save();
  rCtx.textAlign = 'center';
  rCtx.textBaseline = 'middle';
  rCtx.fillStyle = 'rgb(118, 118, 118)';
  rCtx.font = '900 132px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  rCtx.fillText('APEX', 512, 465);
  rCtx.font = '900 168px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  rCtx.fillText('DH-29', 512, 975);
  rCtx.restore();

  bCtx.save();
  bCtx.textAlign = 'center';
  bCtx.textBaseline = 'middle';
  bCtx.fillStyle = '#b4b4b4';
  bCtx.font = '900 132px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  bCtx.fillText('APEX', 512, 465);
  bCtx.font = '900 168px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  bCtx.fillText('DH-29', 512, 975);
  bCtx.restore();
  aCtx.restore();

  // --- Back Typography (centered at x = 1536, reads LEFT-TO-RIGHT) ---
  aCtx.save();
  aCtx.textAlign = 'center';
  aCtx.textBaseline = 'middle';

  // Upper yoke: APEX FACTORY
  aCtx.font = '900 84px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  aCtx.fillStyle = '#11141b';
  aCtx.fillText('APEX FACTORY', 1536, 445);

  aCtx.fillStyle = '#ff4d8d';
  aCtx.fillRect(1310, 502, 452, 10);

  // Subtle vertical spine channel shading for visual depth behind D3O protector
  const spineShade = aCtx.createLinearGradient(1420, 0, 1652, 0);
  spineShade.addColorStop(0, 'rgba(0,0,0,0)');
  spineShade.addColorStop(0.5, 'rgba(0,0,0,0.28)');
  spineShade.addColorStop(1, 'rgba(0,0,0,0)');
  aCtx.fillStyle = spineShade;
  aCtx.fillRect(1420, 620, 232, 1280);

  // Bold World-Cup Race Number: 29
  aCtx.font = '900 540px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  aCtx.fillStyle = '#eef2f9';
  aCtx.strokeStyle = '#090b10';
  aCtx.lineWidth = 22;
  aCtx.strokeText('29', 1536, 1060);
  aCtx.strokeStyle = '#ff4d8d';
  aCtx.lineWidth = 8;
  aCtx.strokeText('29', 1536, 1060);
  aCtx.fillText('29', 1536, 1060);

  // Subtle horizontal race tagline below number
  aCtx.font = '800 44px "Helvetica Neue", Arial, sans-serif';
  aCtx.fillStyle = '#c8d0df';
  aCtx.fillText('DH-29  •  CARBON PRO', 1536, 1735);

  rCtx.save();
  rCtx.textAlign = 'center';
  rCtx.textBaseline = 'middle';
  rCtx.fillStyle = 'rgb(118, 118, 118)';
  rCtx.font = '900 84px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  rCtx.fillText('APEX FACTORY', 1536, 445);
  rCtx.font = '900 540px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  rCtx.fillText('29', 1536, 1060);
  rCtx.restore();

  bCtx.save();
  bCtx.textAlign = 'center';
  bCtx.textBaseline = 'middle';
  bCtx.fillStyle = '#b4b4b4';
  bCtx.font = '900 84px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  bCtx.fillText('APEX FACTORY', 1536, 445);
  bCtx.font = '900 540px "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  bCtx.fillText('29', 1536, 1060);
  bCtx.restore();
  aCtx.restore();

  // --- Woven collar binding band + rubberized grip print at top (y = 0..88) ---
  aCtx.fillStyle = '#22262e';
  aCtx.fillRect(0, 0, REF_SIZE, 74);
  aCtx.fillStyle = '#ff4d8d';
  aCtx.fillRect(0, 74, REF_SIZE, 10);
  // Rubberized collar grip dashes
  aCtx.fillStyle = '#252a36';
  rCtx.fillStyle = 'rgb(88, 88, 88)'; // glossy silicone grip
  bCtx.fillStyle = '#c8c8c8';
  for (let x = 24; x < REF_SIZE; x += 64) {
    aCtx.fillRect(x, 22, 36, 26);
    rCtx.fillRect(x, 22, 36, 26);
    bCtx.fillRect(x, 22, 36, 26);
  }

  // --- Procedural fold AO shading baked into albedo & bump matching 3D cloth wrinkles ---
  const aoStep = 16;
  for (let py = 0; py < REF_SIZE; py += aoStep) {
    const v = 1 - (py + aoStep * 0.5) / REF_SIZE;
    for (let px = 0; px < REF_SIZE; px += aoStep) {
      const u = (px + aoStep * 0.5) / REF_SIZE;
      const w = evalClothWrinkle(u, v); // ~ -0.01 .. +0.01
      const norm = Math.max(-1, Math.min(1, w / 0.0065));
      if (norm < -0.08) {
        aCtx.fillStyle = `rgba(0,0,0,${(-norm * 0.24).toFixed(3)})`;
        aCtx.fillRect(px, py, aoStep, aoStep);
        bCtx.fillStyle = `rgba(40,40,40,${(-norm * 0.35).toFixed(3)})`;
        bCtx.fillRect(px, py, aoStep, aoStep);
      } else if (norm > 0.12) {
        aCtx.fillStyle = `rgba(255,255,255,${(norm * 0.045).toFixed(3)})`;
        aCtx.fillRect(px, py, aoStep, aoStep);
        bCtx.fillStyle = `rgba(230,230,230,${(norm * 0.28).toFixed(3)})`;
        bCtx.fillRect(px, py, aoStep, aoStep);
      }
    }
  }

  aCtx.restore();
  bCtx.restore();
  rCtx.restore();

  const albedo = configureTexture(THREE, albedoCanvas, true, 1, 1, 8);
  const bumpMap = configureTexture(THREE, bumpCanvas, false, 1, 1, 8);
  const roughnessMap = configureTexture(THREE, roughCanvas, false, 1, 1, 4);

  return { albedo, bumpMap, roughnessMap };
}

/**
 * Generates 512x512 procedural 2x2 twill carbon-fiber weave textures.
 */
function createCarbonTextureSet(THREE) {
  const S = 512;
  const aCanvas = makeCanvas(S, S);
  const bCanvas = makeCanvas(S, S);
  if (!aCanvas || !bCanvas) return { albedo: null, bumpMap: null };

  const aCtx = aCanvas.getContext('2d');
  const bCtx = bCanvas.getContext('2d');
  aCtx.fillStyle = '#0d0f13';
  aCtx.fillRect(0, 0, S, S);
  bCtx.fillStyle = '#606060';
  bCtx.fillRect(0, 0, S, S);

  const cell = 16;
  for (let row = 0; row < S / cell; row++) {
    for (let col = 0; col < S / cell; col++) {
      const phase = (row + col) % 4;
      const x = col * cell;
      const y = row * cell;
      const isWarp = phase < 2;
      const grad = isWarp
        ? aCtx.createLinearGradient(x, y, x + cell, y)
        : aCtx.createLinearGradient(x, y, x, y + cell);
      grad.addColorStop(0.0, '#101319');
      grad.addColorStop(0.5, isWarp ? '#2c313d' : '#232833');
      grad.addColorStop(1.0, '#0e1016');
      aCtx.fillStyle = grad;
      aCtx.fillRect(x, y, cell - 1, cell - 1);

      bCtx.fillStyle = isWarp ? '#9f9f9f' : '#787878';
      bCtx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
    }
  }

  return {
    albedo: configureTexture(THREE, aCanvas, true, 3, 3, 8),
    bumpMap: configureTexture(THREE, bCanvas, false, 3, 3, 8),
  };
}

/**
 * Generates 256x256 perforated EVA foam bump texture for neck-brace underside pads.
 */
function createFoamBumpTexture(THREE) {
  const S = 256;
  const c = makeCanvas(S, S);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#a0a0a0';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#383838';
  for (let y = 8; y < S; y += 16) {
    const off = ((y / 16) % 2) * 8;
    for (let x = 8; x < S; x += 16) {
      ctx.beginPath();
      ctx.arc((x + off) % S, y, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return configureTexture(THREE, c, false, 2, 2, 4);
}

/**
 * Linearly interpolate piecewise table of [t, value].
 */
function sampleProfile(table, t) {
  if (t <= table[0][0]) return table[0][1];
  for (let i = 0; i < table.length - 1; i++) {
    const [t0, v0] = table[i];
    const [t1, v1] = table[i + 1];
    if (t <= t1) {
      const a = (t - t0) / (t1 - t0);
      // Smooth Hermite interpolation for organic anatomy
      const s = a * a * (3 - 2 * a);
      return v0 + (v1 - v0) * s;
    }
  }
  return table[table.length - 1][1];
}

/**
 * Builds the custom lofted anatomical DH jersey BufferGeometry.
 * 48 radial x 36 vertical segments following the downhill attack spine curve.
 * Normals strictly outward; UVs cleanly unsplit front/back reading LEFT-TO-RIGHT.
 */
function buildSculptedJerseyGeometry(THREE, rel) {
  const radialSegs = 48;
  const verticalSegs = 36;

  // True athletic downhill attack spine curve from pelvis hem up to collar opening (world coords)
  const spineWorldPts = [
    new THREE.Vector3(0, 0.955, -0.345), // Hem draping over shorts waistband
    new THREE.Vector3(0, 1.005, -0.310), // Pelvis / hip bridge
    new THREE.Vector3(0, 1.080, -0.232), // Tapered athletic waist
    new THREE.Vector3(0, 1.185, -0.126), // Lower ribcage / lats flare
    new THREE.Vector3(0, 1.285, -0.025), // Broad chest / pecs / shoulder line
    new THREE.Vector3(0, 1.348, 0.015),  // Upper traps / deltoid yoke
    new THREE.Vector3(0, 1.385, 0.030),  // Collar neckline base
  ];
  const spineCurve = new THREE.CatmullRomCurve3(spineWorldPts.map((p) => rel(p.x, p.y, p.z)));

  // Anatomical width (half-width along X) & front/back thickness profiles (meters)
  const widthTable = [
    [0.00, 0.148], // Loose hem over shorts
    [0.14, 0.138], // Hip wrap
    [0.34, 0.126], // Tapered athletic waist
    [0.54, 0.152], // Lat flare
    [0.74, 0.188], // Broad chest / deltoid yoke
    [0.84, 0.194], // Exact shoulder width meeting RiderArmsModule
    [0.93, 0.142], // Trapezius slope
    [1.00, 0.076], // Collar neck base
  ];
  const frontDepthTable = [
    [0.00, 0.104], // Front hem drape
    [0.16, 0.098],
    [0.36, 0.096], // Flat athletic core
    [0.60, 0.114], // Ribcage
    [0.78, 0.128], // Sculpted pectorals
    [0.90, 0.102], // Upper chest
    [1.00, 0.068], // Front collar scoop
  ];
  const backDepthTable = [
    [0.00, 0.108], // Lower back hem
    [0.16, 0.102],
    [0.36, 0.092], // Lumbar curve
    [0.60, 0.112], // Mid-back
    [0.78, 0.124], // Scapula / shoulder blades
    [0.90, 0.102], // Upper traps
    [1.00, 0.068], // Rear collar
  ];

  const positions = [];
  const uvs = [];
  const indices = [];
  const spineCenters = [];

  const R = new THREE.Vector3(1, 0, 0); // Strictly rider left (+X)
  const T = new THREE.Vector3();
  const F = new THREE.Vector3();

  for (let j = 0; j <= verticalSegs; j++) {
    const v = j / verticalSegs;
    const center = spineCurve.getPoint(v);
    spineCurve.getTangent(v, T).normalize();
    // F = normalize(R x T) -> strictly forward & perpendicular to forward-leaning spine
    F.crossVectors(R, T).normalize();

    const halfW = sampleProfile(widthTable, v);
    const fDepth = sampleProfile(frontDepthTable, v);
    const bDepth = sampleProfile(backDepthTable, v);

    // Subtle square-shouldered superellipse exponent higher at chest/shoulders
    const chestFactor = Math.exp(-Math.pow((v - 0.78) / 0.18, 2));
    const nExp = 2.0 + 0.55 * chestFactor;

    for (let i = 0; i <= radialSegs; i++) {
      const u = i / radialSegs;
      const theta = u * Math.PI * 2;
      // Seam at rider RIGHT (-X, u=0/1). Front (+F) centered at u=0.25. Back (-F) centered at u=0.75.
      const dirX = -Math.cos(theta);
      const dirF = Math.sin(theta);

      const isFront = dirF >= 0;
      const depth = isFront ? fDepth : bDepth;

      // Superellipse anatomical shaping (broadens shoulders & pecs without balloon oval look)
      const sx = Math.sign(dirX) * Math.pow(Math.abs(dirX), 2.0 / nExp);
      const sz = Math.sign(dirF) * Math.pow(Math.abs(dirF), 2.0 / nExp);

      let rx = sx * halfW;
      let rf = sz * depth;

      // Sculpted pectoral separation & volume (front chest, v ~ 0.68..0.86)
      if (isFront) {
        const pecV = Math.exp(-Math.pow((v - 0.77) / 0.085, 2));
        const pecL = Math.exp(-Math.pow((dirX - 0.42) / 0.28, 2));
        const pecR = Math.exp(-Math.pow((dirX + 0.42) / 0.28, 2));
        const sternumDip = Math.exp(-Math.pow(dirX / 0.14, 2));
        rf += pecV * ((pecL + pecR) * 0.011 - sternumDip * 0.0055);
      } else {
        // Sculpted shoulder-blade (scapula) contours & central spine valley on upper back
        const scapV = Math.exp(-Math.pow((v - 0.77) / 0.11, 2));
        const scapL = Math.exp(-Math.pow((dirX - 0.46) / 0.26, 2));
        const scapR = Math.exp(-Math.pow((dirX + 0.46) / 0.26, 2));
        const spineValley = Math.exp(-Math.pow(dirX / 0.16, 2)) * Math.exp(-Math.pow((v - 0.58) / 0.28, 2));
        rf -= scapV * (scapL + scapR) * 0.0095;
        rf += spineValley * 0.0075;
      }

      // Procedural 3D cloth wrinkle folds (gentle diagonal creases + waist/hem drape)
      const wrinkle = evalClothWrinkle(u, v);
      const radLen = Math.hypot(rx, rf) || 1;
      rx += (rx / radLen) * wrinkle;
      rf += (rf / radLen) * wrinkle;

      // Slight vertical drape dip at rear lower hem (classic DH jersey drop-tail!)
      const dropTail = !isFront ? Math.pow(-dirF, 1.4) * Math.exp(-v / 0.12) * -0.028 : 0;

      const vx = center.x + rx * R.x + rf * F.x + dropTail * T.x;
      const vy = center.y + rx * R.y + rf * F.y + dropTail * T.y;
      const vz = center.z + rx * R.z + rf * F.z + dropTail * T.z;

      positions.push(vx, vy, vz);
      uvs.push(u, v);
      spineCenters.push(center.x, center.y, center.z);
    }
  }

  const stride = radialSegs + 1;
  for (let j = 0; j < verticalSegs; j++) {
    for (let i = 0; i < radialSegs; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride + 1;
      const d = a + stride;
      // Outward CCW winding verified for (+u) x (+v) = outward normal
      indices.push(a, b, c, a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Mathematical outward normal safety check
  const nrm = geo.attributes.normal.array;
  const pos = geo.attributes.position.array;
  let outwardDotSum = 0;
  for (let k = 0; k < pos.length; k += 3) {
    const ox = pos[k] - spineCenters[k];
    const oy = pos[k + 1] - spineCenters[k + 1];
    const oz = pos[k + 2] - spineCenters[k + 2];
    outwardDotSum += ox * nrm[k] + oy * nrm[k + 1] + oz * nrm[k + 2];
  }
  if (outwardDotSum < 0) {
    // Flip winding if ever inverted
    const idx = geo.index.array;
    for (let t = 0; t < idx.length; t += 3) {
      const tmp = idx[t + 1];
      idx[t + 1] = idx[t + 2];
      idx[t + 2] = tmp;
    }
    geo.index.needsUpdate = true;
    geo.computeVertexNormals();
  }

  return geo;
}

/**
 * Builds the sleek, low-profile sculpted Leatt GPX 6.5 Carbon Neck Brace.
 * Replaces bulky torus tubes with razor-thin flat-profile carbon plates, collarbone relief cutouts,
 * perforated foam underside pads, rose/red emergency-release latches, and split rear thoracic strut.
 */
function buildNeckBrace(THREE, rel, materials) {
  const braceGroup = new THREE.Group();
  braceGroup.name = 'LeattGPX65CarbonBrace';

  // Brace sits right around the jersey collar base, pitched forward with the upper spine
  const anchor = rel(0, 1.380, 0.025);
  braceGroup.position.copy(anchor);
  braceGroup.rotation.x = 0.62; // Aligned perpendicular to the ~41 deg attack torso slope

  // Helper to create flat beveled carbon plate with subtle curvature
  const makeCurvedPlate = (shape, depth, bevel, curveDropFn) => {
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      curveSegments: 16,
    });
    geo.translate(0, 0, -depth * 0.5);
    // Rotate so extrusion lies mostly flat in XZ plane, depth along Y
    geo.rotateX(-Math.PI * 0.5);
    if (curveDropFn) {
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const y = p.getY(i);
        const z = p.getZ(i);
        p.setY(i, y + curveDropFn(x, z));
      }
      geo.computeVertexNormals();
    }
    return geo;
  };

  // --- 1. Two flat contoured front chest-wings with collarbone relief cutouts ---
  [-1, 1].forEach((side) => {
    const wingShape = new THREE.Shape();
    // Shape in (x, z_inverted_after_rotateX): +y in 2D maps to -z after rotateX(-PI/2)
    // So use -z for forward chest projection
    wingShape.moveTo(side * 0.022, -0.056);
    wingShape.quadraticCurveTo(side * 0.072, -0.052, side * 0.118, -0.028);
    wingShape.quadraticCurveTo(side * 0.128, -0.075, side * 0.105, -0.118);
    wingShape.lineTo(side * 0.028, -0.114);
    wingShape.quadraticCurveTo(side * 0.015, -0.088, side * 0.022, -0.056);

    const drop = (x, z) => -Math.pow(Math.abs(x), 1.7) * 1.15 - Math.max(0, z - 0.06) * 0.28;
    const plateGeo = makeCurvedPlate(wingShape, 0.0055, 0.0018, drop);
    const wing = new THREE.Mesh(plateGeo, materials.carbon);
    wing.name = side > 0 ? 'BraceChestWingLeft' : 'BraceChestWingRight';
    wing.castShadow = true;
    braceGroup.add(wing);

    // Perforated EVA foam underside pad
    const foamGeo = makeCurvedPlate(wingShape, 0.006, 0.0012, (x, z) => drop(x, z) - 0.0055);
    const foam = new THREE.Mesh(foamGeo, materials.foam);
    foam.scale.set(0.95, 1.0, 0.95);
    braceGroup.add(foam);

    // Subtle electric-rose racing pinstripe accent along front edge of carbon wing
    const stripeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.032, 0.0038 + drop(side * 0.032, 0.108), 0.108),
      new THREE.Vector3(side * 0.068, 0.0038 + drop(side * 0.068, 0.111), 0.111),
      new THREE.Vector3(side * 0.100, 0.0038 + drop(side * 0.100, 0.109), 0.109),
    ]);
    const stripeGeo = new THREE.TubeGeometry(stripeCurve, 12, 0.0016, 6, false);
    braceGroup.add(new THREE.Mesh(stripeGeo, materials.accentRose));
  });

  // --- 2. Sleek flat-profile neck rim collar (thin ergonomic ribbon, NOT a thick torus!) ---
  const rimPts = [];
  const rimSteps = 44;
  for (let i = 0; i <= rimSteps; i++) {
    const a = (i / rimSteps) * Math.PI * 2;
    const rx = Math.sin(a) * 0.098;
    const rz = Math.cos(a) * 0.092;
    // Slight front dip for chin clearance, rear rise for helmet back-edge catch
    const ry = 0.016 - Math.cos(a) * 0.009 + Math.pow(Math.sin(a), 2) * 0.005 - Math.abs(rx) * 0.08;
    rimPts.push(new THREE.Vector3(rx, ry, rz));
  }
  const rimCurve = new THREE.CatmullRomCurve3(rimPts, true);
  // Build flat oval/ribbon cross-section extruded around the neck opening
  const rimGeo = new THREE.TubeGeometry(rimCurve, 56, 0.0075, 10, true);
  // Flatten vertically & widen horizontally slightly for crisp low-profile blade feel
  const rp = rimGeo.attributes.position;
  for (let i = 0; i < rp.count; i++) {
    const x = rp.getX(i);
    const y = rp.getY(i);
    const z = rp.getZ(i);
    const radialScale = 1.0 + Math.abs(y - 0.015) * 0.15;
    rp.setXYZ(i, x * radialScale, y * 0.72 + 0.008, z * radialScale);
  }
  rimGeo.computeVertexNormals();
  const rimMesh = new THREE.Mesh(rimGeo, materials.carbon);
  rimMesh.name = 'BraceHelmetRim';
  rimMesh.castShadow = true;
  braceGroup.add(rimMesh);

  // Subtle matte padding rim directly under helmet rim
  const innerPadGeo = new THREE.TubeGeometry(rimCurve, 44, 0.006, 8, true);
  innerPadGeo.scale(0.95, 0.55, 0.95);
  innerPadGeo.translate(0, 0.003, 0);
  braceGroup.add(new THREE.Mesh(innerPadGeo, materials.foam));

  // --- 3. Side chassis rails + emergency-release #ff4d8d latches ---
  [-1, 1].forEach((side) => {
    const railCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.105, -0.022, 0.078),
      new THREE.Vector3(side * 0.128, -0.012, 0.022),
      new THREE.Vector3(side * 0.122, -0.008, -0.036),
      new THREE.Vector3(side * 0.095, -0.014, -0.078),
    ]);
    const railGeo = new THREE.TubeGeometry(railCurve, 20, 0.0068, 8, false);
    railGeo.scale(1.0, 0.65, 1.0);
    const rail = new THREE.Mesh(railGeo, materials.carbon);
    rail.castShadow = true;
    braceGroup.add(rail);

    // Quick-release emergency latch button (#ff4d8d)
    const latchGeo = new THREE.BoxGeometry(0.011, 0.007, 0.022);
    const latch = new THREE.Mesh(latchGeo, materials.accentRose);
    latch.position.set(side * 0.130, -0.004, 0.018);
    latch.rotation.z = side * -0.22;
    braceGroup.add(latch);

    // Tiny titanium hex pivot bolt on latch
    const boltGeo = new THREE.CylinderGeometry(0.0028, 0.0028, 0.013, 6);
    boltGeo.rotateZ(Math.PI * 0.5);
    const bolt = new THREE.Mesh(boltGeo, materials.titanium);
    bolt.position.set(side * 0.131, -0.004, 0.018);
    braceGroup.add(bolt);
  });

  // --- 4. Split rear carbon thoracic strut angled cleanly down the upper spine ---
  // Positioned between the shoulder blades flush against jersey back
  [-1, 1].forEach((side) => {
    const strutCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.026, -0.002, -0.072),
      new THREE.Vector3(side * 0.030, -0.056, -0.106),
      new THREE.Vector3(side * 0.024, -0.122, -0.140),
    ]);
    const strutGeo = new THREE.TubeGeometry(strutCurve, 18, 0.0085, 8, false);
    // Flatten into sleek blade
    const sp = strutGeo.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const y = sp.getY(i);
      const z = sp.getZ(i);
      sp.setY(i, y * 0.78);
      sp.setZ(i, z);
    }
    strutGeo.computeVertexNormals();
    const strut = new THREE.Mesh(strutGeo, materials.carbon);
    strut.name = side > 0 ? 'BraceThoracicStrutLeft' : 'BraceThoracicStrutRight';
    strut.castShadow = true;
    braceGroup.add(strut);

    // Small underside foam pad at tip of each rear strut resting on jersey back
    const tipPad = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.006, 0.036), materials.foam);
    tipPad.position.set(side * 0.024, -0.112, -0.136);
    tipPad.rotation.x = 1.05;
    braceGroup.add(tipPad);
  });

  // Rear anodized titanium hinge yoke joining split struts
  const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.011, 0.024), materials.titanium);
  yoke.position.set(0, 0.006, -0.092);
  yoke.rotation.x = 0.32;
  braceGroup.add(yoke);

  const yokeRosePin = new THREE.Mesh(new THREE.CylinderGeometry(0.0036, 0.0036, 0.072, 10), materials.accentRose);
  yokeRosePin.rotation.z = Math.PI * 0.5;
  yokeRosePin.position.set(0, 0.006, -0.092);
  braceGroup.add(yokeRosePin);

  return braceGroup;
}

/**
 * Builds the low-profile articulated D3O/carbon back-protector spine ridge & lower lumbar race pouch.
 */
function buildBackDetails(THREE, rel, materials) {
  const detailGroup = new THREE.Group();
  detailGroup.name = 'ProDHRaceBackDetails';

  // Articulated 5-segment D3O/carbon spine ridge running down upper/mid back
  const spinePts = [
    { pos: [0, 1.245, -0.188], rotX: 0.74, w: 0.078, h: 0.036 },
    { pos: [0, 1.202, -0.232], rotX: 0.74, w: 0.074, h: 0.036 },
    { pos: [0, 1.158, -0.275], rotX: 0.72, w: 0.068, h: 0.036 },
    { pos: [0, 1.114, -0.318], rotX: 0.69, w: 0.062, h: 0.034 },
    { pos: [0, 1.072, -0.358], rotX: 0.64, w: 0.056, h: 0.032 },
  ];

  spinePts.forEach((seg, idx) => {
    const pShape = new THREE.Shape();
    const hw = seg.w * 0.5;
    const hh = seg.h * 0.5;
    pShape.moveTo(-hw, hh * 0.4);
    pShape.lineTo(0, hh);
    pShape.lineTo(hw, hh * 0.4);
    pShape.lineTo(hw * 0.85, -hh);
    pShape.lineTo(0, -hh * 0.55);
    pShape.lineTo(-hw * 0.85, -hh);
    pShape.closePath();

    const pGeo = new THREE.ExtrudeGeometry(pShape, {
      depth: 0.008,
      bevelEnabled: true,
      bevelThickness: 0.0022,
      bevelSize: 0.0022,
      bevelSegments: 2,
    });
    pGeo.translate(0, 0, -0.004);
    const plate = new THREE.Mesh(pGeo, idx % 2 === 0 ? materials.carbon : materials.d3oMat);
    const p = rel(seg.pos[0], seg.pos[1], seg.pos[2]);
    plate.position.copy(p);
    plate.rotation.x = seg.rotX;
    plate.castShadow = true;
    detailGroup.add(plate);
  });

  // Sleek low-profile race timing transponder / micro hydration pouch tucked at lower back
  const pouchShape = new THREE.Shape();
  pouchShape.moveTo(-0.072, -0.026);
  pouchShape.quadraticCurveTo(0, -0.034, 0.072, -0.026);
  pouchShape.lineTo(0.080, 0.024);
  pouchShape.quadraticCurveTo(0, 0.032, -0.080, 0.024);
  pouchShape.closePath();

  const pouchGeo = new THREE.ExtrudeGeometry(pouchShape, {
    depth: 0.022,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.005,
    bevelSegments: 3,
  });
  pouchGeo.translate(0, 0, -0.011);
  const pouch = new THREE.Mesh(pouchGeo, materials.pouchMat);
  pouch.name = 'RaceTransponderPouch';
  pouch.position.copy(rel(0, 1.008, -0.432));
  pouch.rotation.x = 0.56;
  pouch.castShadow = true;
  detailGroup.add(pouch);

  // Tiny #ff4d8d zipper pull-tab loop on transponder pouch
  const pullTab = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.005, 0.009), materials.accentRose);
  pullTab.position.copy(rel(0, 1.022, -0.452));
  pullTab.rotation.x = 0.56;
  detailGroup.add(pullTab);

  return detailGroup;
}

/**
 * Main exported builder for Rider V3 Torso, Jersey & Armor.
 */
export function buildRiderTorso(THREE, opts = {}) {
  const baseBodyPos = opts.baseBodyPos
    ? new THREE.Vector3(opts.baseBodyPos.x, opts.baseBodyPos.y, opts.baseBodyPos.z)
    : new THREE.Vector3(0, 1.04, -0.27);

  const rel = (x, y, z) =>
    new THREE.Vector3(x - baseBodyPos.x, y - baseBodyPos.y, z - baseBodyPos.z);

  const torsoGroup = new THREE.Group();
  torsoGroup.name = 'RiderTorso';

  // Exact world-coordinate interface anchors
  const headMountPos = rel(0, 1.500, 0.068);
  const shoulderAnchors = {
    left: rel(0.194, 1.304, -0.010),
    right: rel(-0.194, 1.304, -0.010),
  };

  // --- Procedural PBR Textures ---
  const jerseyTextures = createJerseyTextureSet(THREE);
  const carbonTextures = createCarbonTextureSet(THREE);
  const foamBump = createFoamBumpTexture(THREE);

  const jerseyTextureSet = {
    albedo: jerseyTextures.albedo,
    bumpMap: jerseyTextures.bumpMap,
    roughnessMap: jerseyTextures.roughnessMap,
    carbonAlbedo: carbonTextures.albedo,
    carbonBump: carbonTextures.bumpMap,
    foamBump,
  };

  // --- Sunset Fresnel Rim-Light Shader Hook (Point 4: shadow separation) ---
  const applySunsetRimLight = (mat, cacheKey = 'rider-torso-sunset-rim-v1') => {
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

  // --- PBR Materials ---
  const jerseyMat = applySunsetRimLight(new THREE.MeshStandardMaterial({
    map: jerseyTextures.albedo,
    bumpMap: jerseyTextures.bumpMap,
    bumpScale: 0.0045,
    roughnessMap: jerseyTextures.roughnessMap,
    roughness: 1.0, // Driven by roughnessMap (matte ~0.86 fabric, ~0.55 print)
    metalness: 0.06,
    side: THREE.FrontSide,
  }), 'rider-torso-sunset-rim-jersey-v1');

  const carbonMat = applySunsetRimLight(new THREE.MeshStandardMaterial({
    map: carbonTextures.albedo,
    bumpMap: carbonTextures.bumpMap,
    bumpScale: 0.0018,
    roughness: 0.28,
    metalness: 0.42,
    color: 0xffffff,
  }), 'rider-torso-sunset-rim-carbon-v1');

  const foamMat = applySunsetRimLight(new THREE.MeshStandardMaterial({
    color: 0x2d333f,
    bumpMap: foamBump,
    bumpScale: 0.0025,
    roughness: 0.88,
    metalness: 0.03,
  }), 'rider-torso-sunset-rim-foam-v1');

  const accentRoseMat = new THREE.MeshStandardMaterial({
    color: 0xff4d8d,
    roughness: 0.30,
    metalness: 0.25,
    emissive: 0x3b091c,
    emissiveIntensity: 0.35,
  });

  const titaniumMat = new THREE.MeshStandardMaterial({
    color: 0xcbd2df,
    roughness: 0.26,
    metalness: 0.85,
  });

  const d3oMat = applySunsetRimLight(new THREE.MeshStandardMaterial({
    color: 0x303643,
    bumpMap: foamBump,
    bumpScale: 0.0012,
    roughness: 0.60,
    metalness: 0.16,
  }), 'rider-torso-sunset-rim-d3o-v1');

  const pouchMat = applySunsetRimLight(new THREE.MeshStandardMaterial({
    color: 0x2d333f,
    bumpMap: jerseyTextures.bumpMap,
    bumpScale: 0.0022,
    roughness: 0.78,
    metalness: 0.08,
  }), 'rider-torso-sunset-rim-pouch-v1');

  const balaclavaMat = applySunsetRimLight(new THREE.MeshStandardMaterial({
    color: 0x2a2f3a,
    roughness: 0.88,
    metalness: 0.02,
  }), 'rider-torso-sunset-rim-balaclava-v1');

  const shortsBridgeMat = applySunsetRimLight(new THREE.MeshStandardMaterial({
    color: 0x2d333f,
    roughness: 0.82,
    metalness: 0.05,
  }), 'rider-torso-sunset-rim-shorts-v1');

  const materials = {
    carbon: carbonMat,
    foam: foamMat,
    accentRose: accentRoseMat,
    titanium: titaniumMat,
    d3oMat,
    pouchMat,
  };

  // --- 1. Anatomical Sculpted DH Jersey ---
  const jerseyGeo = buildSculptedJerseyGeometry(THREE, rel);
  const jerseyMesh = new THREE.Mesh(jerseyGeo, jerseyMat);
  jerseyMesh.name = 'SculptedDHJersey';
  jerseyMesh.castShadow = true;
  jerseyMesh.receiveShadow = true;
  torsoGroup.add(jerseyMesh);

  // --- 2. Sculpted Pelvis / Hip Bridge seamlessly meeting RiderLegsModule ---
  // Bridge center: (0, 0.985, -0.330), Left hip: (+0.112, 0.968, -0.340), Right hip: (-0.112, 0.968, -0.320)
  const pelvisBridgeGroup = new THREE.Group();
  pelvisBridgeGroup.name = 'PelvisHipBridge';

  const pelvisCoreGeo = new THREE.SphereGeometry(0.118, 24, 16);
  pelvisCoreGeo.scale(1.18, 0.66, 0.88);
  const pelvisCore = new THREE.Mesh(pelvisCoreGeo, shortsBridgeMat);
  pelvisCore.position.copy(rel(0, 0.985, -0.330));
  pelvisCore.castShadow = true;
  pelvisCore.receiveShadow = true;
  pelvisBridgeGroup.add(pelvisCore);

  // Subtle hip socket gussets at exact left/right hip coordinates
  const hipGeo = new THREE.SphereGeometry(0.072, 18, 14);
  hipGeo.scale(1.0, 0.92, 0.96);
  const hipLeft = new THREE.Mesh(hipGeo, shortsBridgeMat);
  hipLeft.position.copy(rel(0.112, 0.968, -0.340));
  pelvisBridgeGroup.add(hipLeft);

  const hipRight = new THREE.Mesh(hipGeo, shortsBridgeMat);
  hipRight.position.copy(rel(-0.112, 0.968, -0.320));
  pelvisBridgeGroup.add(hipRight);

  torsoGroup.add(pelvisBridgeGroup);

  // --- 3. Shoulder-Cap Gussets seamlessly transitioning to RiderArmsModule ---
  [-1, 1].forEach((side) => {
    const shAnchor = side > 0 ? shoulderAnchors.left : shoulderAnchors.right;
    const capGeo = new THREE.SphereGeometry(0.068, 20, 16);
    capGeo.scale(1.08, 0.92, 1.05);
    const cap = new THREE.Mesh(capGeo, titaniumMat.clone());
    cap.material.color.set(0xdde2ec);
    cap.material.metalness = 0.08;
    cap.material.roughness = 0.66;
    cap.material.bumpMap = jerseyTextures.bumpMap;
    cap.material.bumpScale = 0.0025;
    applySunsetRimLight(cap.material, 'rider-torso-sunset-rim-shoulder-v1');
    cap.name = side > 0 ? 'ShoulderSocketCapLeft' : 'ShoulderSocketCapRight';
    cap.position.copy(shAnchor);
    cap.castShadow = true;
    cap.receiveShadow = true;
    torsoGroup.add(cap);

    // Subtle dark rubberized raglan collar seam cuff framing the shoulder cap
    const seamRingGeo = new THREE.TorusGeometry(0.064, 0.0045, 8, 24);
    const seamRing = new THREE.Mesh(seamRingGeo, balaclavaMat);
    seamRing.position.copy(shAnchor);
    seamRing.position.x -= side * 0.022;
    seamRing.rotation.y = Math.PI * 0.5;
    seamRing.rotation.z = side * 0.25;
    torsoGroup.add(seamRing);
  });

  // --- 4. Sculpted Neck / Balaclava Base Layer connecting collar -> helmet mount (0, 1.500, 0.068) ---
  const neckCurve = new THREE.CatmullRomCurve3([
    rel(0, 1.355, 0.018),
    rel(0, 1.425, 0.044),
    rel(0, 1.500, 0.068),
  ]);
  const neckGeo = new THREE.TubeGeometry(neckCurve, 16, 0.056, 20, false);
  // Subtle taper & forward SCM contour
  const np = neckGeo.attributes.position;
  for (let i = 0; i < np.count; i++) {
    const x = np.getX(i);
    const y = np.getY(i);
    const z = np.getZ(i);
    const base = rel(0, 1.355, 0.018);
    const t = Math.max(0, Math.min(1, (y - base.y) / 0.145));
    const scaleXZ = 1.08 - 0.14 * t;
    np.setX(i, x * scaleXZ);
    np.setZ(i, z);
  }
  neckGeo.computeVertexNormals();
  const neckMesh = new THREE.Mesh(neckGeo, balaclavaMat);
  neckMesh.name = 'RiderNeckBalaclava';
  neckMesh.castShadow = true;
  neckMesh.receiveShadow = true;
  torsoGroup.add(neckMesh);

  // Subtle woven collar trim ring right at neckline opening
  const collarTrimGeo = new THREE.TorusGeometry(0.068, 0.0085, 10, 32);
  collarTrimGeo.scale(1.06, 0.96, 1.0);
  const collarTrim = new THREE.Mesh(collarTrimGeo, balaclavaMat);
  collarTrim.position.copy(rel(0, 1.379, 0.028));
  collarTrim.rotation.x = Math.PI * 0.5 + 0.62;
  torsoGroup.add(collarTrim);

  // --- 5. Sleek Sculpted Low-Profile Leatt GPX 6.5 Carbon Neck Brace ---
  const neckBrace = buildNeckBrace(THREE, rel, materials);
  torsoGroup.add(neckBrace);

  // --- 6. Pro DH Race Back Details (D3O/carbon spine ridge + transponder pouch) ---
  const backDetails = buildBackDetails(THREE, rel, materials);
  torsoGroup.add(backDetails);

  // Merge static leaf meshes by (material.uuid, castShadow, receiveShadow, renderOrder)
  const preMergeGeos = new Set();
  torsoGroup.traverse((obj) => {
    if (obj.isMesh && obj.geometry) preMergeGeos.add(obj.geometry);
  });
  mergeStaticMeshesInGroup(torsoGroup, { recursive: true });

  // --- Cleanup handler ---
  const dispose = () => {
    const seenGeo = new Set();
    const seenMat = new Set();
    for (const g of preMergeGeos) {
      if (!seenGeo.has(g)) {
        seenGeo.add(g);
        g.dispose();
      }
    }
    torsoGroup.traverse((obj) => {
      if (obj.geometry && !seenGeo.has(obj.geometry)) {
        seenGeo.add(obj.geometry);
        obj.geometry.dispose();
      }
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if (m && !seenMat.has(m)) {
            seenMat.add(m);
            m.dispose();
          }
        });
      }
    });
    Object.values(jerseyTextureSet).forEach((tex) => {
      if (tex && typeof tex.dispose === 'function') tex.dispose();
    });
  };

  return {
    torsoGroup,
    headMountPos,
    shoulderAnchors,
    jerseyTextureSet,
    dispose,
  };
}
