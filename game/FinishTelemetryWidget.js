/**
 * FinishTelemetryWidget.js
 * Standalone motorsport-grade Finish-Screen Run Analytics widget.
 * Persists Personal Best telemetry in localStorage and renders semantic HTML
 * with a 32-point Speed-vs-Distance SVG chart, Sector Delta strip, and 4 metric cards.
 */

const STORAGE_PREFIX = 'apex_dh29_telemetry_pb_v1_';
const PROFILE_POINTS = 32;
const CHART_W = 320;
const CHART_H = 84;
const PAD_L = 28;
const PAD_R = 8;
const PAD_T = 8;
const PAD_B = 14;
const GRID_SPEEDS = [30, 60, 90];

let _gradSeq = 0;

function finite(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getStorageKey(trackId) {
  const safeId = String(trackId || 'default').trim().replace(/[^\w.-]/g, '_');
  return `${STORAGE_PREFIX}${safeId || 'default'}`;
}

function getStorage() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      return localStorage;
    }
  } catch {
    // Ignore storage access errors (private mode, sandbox, SSR).
  }
  return null;
}

function normalizeSpeedProfile(rawProfile) {
  if (!Array.isArray(rawProfile) || rawProfile.length === 0) {
    return null;
  }
  const clean = rawProfile.map((v) => Math.max(0, finite(v, NaN))).filter((v) => Number.isFinite(v));
  if (clean.length === 0) {
    return null;
  }
  if (clean.length === PROFILE_POINTS) {
    return clean.map((v) => Math.round(v * 10) / 10);
  }
  if (clean.length === 1) {
    const val = Math.round(clean[0] * 10) / 10;
    return new Array(PROFILE_POINTS).fill(val);
  }
  // Linear resample to exactly 32 points.
  const out = new Array(PROFILE_POINTS);
  const maxIdx = clean.length - 1;
  for (let i = 0; i < PROFILE_POINTS; i++) {
    const pos = (i / (PROFILE_POINTS - 1)) * maxIdx;
    const i0 = Math.floor(pos);
    const i1 = Math.min(maxIdx, i0 + 1);
    const t = pos - i0;
    const v = clean[i0] + (clean[i1] - clean[i0]) * t;
    out[i] = Math.round(v * 10) / 10;
  }
  return out;
}

function normalizeSectorTimes(rawSectors) {
  if (!Array.isArray(rawSectors) || rawSectors.length === 0) {
    return null;
  }
  const out = rawSectors.slice(0, 3).map((v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
  });
  return out.some((v) => v !== null) ? out : null;
}

function normalizeAnalytics(analytics, finishTimeSec) {
  const src = analytics && typeof analytics === 'object' ? analytics : {};
  const speedProfile = normalizeSpeedProfile(src.speedProfile);
  const sectorTimes = normalizeSectorTimes(src.sectorTimes);

  const profileMax = speedProfile ? Math.max(...speedProfile) : 0;
  const profileAvg = speedProfile
    ? speedProfile.reduce((acc, v) => acc + v, 0) / speedProfile.length
    : 0;

  const maxSpeedKmh = Math.max(
    0,
    finite(src.maxSpeedKmh ?? src.maxSpeed ?? src.topSpeedKmh, profileMax)
  );
  const avgSpeedKmh = Math.max(
    0,
    finite(src.avgSpeedKmh ?? src.avgSpeed ?? src.averageSpeedKmh, profileAvg)
  );

  const pumpCount = Math.max(
    0,
    Math.round(finite(src.pumpCount ?? src.pumpsTotal ?? src.pumpsHit ?? src.pumpHits, 0))
  );
  const pumpHits = Math.max(
    0,
    Math.round(finite(src.pumpHits ?? src.pumpsHit ?? pumpCount, 0))
  );
  const rawPumpPct = src.pumpAccuracyPct ?? src.pumpAccuracy;
  const pumpAccuracyPct = Number.isFinite(Number(rawPumpPct))
    ? clamp(Number(rawPumpPct), 0, 100)
    : pumpCount > 0
      ? clamp((pumpHits / pumpCount) * 100, 0, 100)
      : null;

  const airTimeSec = Math.max(0, finite(src.airTimeTotalSec ?? src.airTimeSec ?? src.airTime ?? src.airtimeSec, 0));
  const cleanLandings = Math.max(
    0,
    Math.round(finite(src.cleanLandings ?? src.cleanLandingCount, 0))
  );
  const aLineCount = Math.max(
    0,
    Math.round(finite(src.aLineCount ?? src.aLines ?? src.aLineCleared, 0))
  );

  const safeFinish = Number.isFinite(Number(finishTimeSec)) && Number(finishTimeSec) >= 0
    ? Number(finishTimeSec)
    : null;

  return {
    finishTimeSec: safeFinish,
    speedProfile,
    sectorTimes,
    maxSpeedKmh,
    avgSpeedKmh,
    pumpAccuracyPct,
    pumpCount,
    airTimeSec,
    cleanLandings,
    aLineCount,
  };
}

/**
 * Saves Personal Best run telemetry to localStorage under
 * `apex_dh29_telemetry_pb_v1_<trackId>`.
 * @param {string} trackId
 * @param {number} finishTimeSec
 * @param {object} [analytics]
 * @returns {object|null} Normalized saved telemetry payload, or null if storage failed.
 */
export function saveBestRunTelemetry(trackId, finishTimeSec, analytics = {}) {
  const safeFinish = Number(finishTimeSec);
  if (!Number.isFinite(safeFinish) || safeFinish <= 0) {
    return null;
  }

  const normalized = normalizeAnalytics(analytics, safeFinish);
  const payload = {
    trackId: String(trackId || 'default'),
    finishTimeSec: Math.round(safeFinish * 1000) / 1000,
    speedProfile: normalized.speedProfile,
    sectorTimes: normalized.sectorTimes,
    maxSpeedKmh: Math.round(normalized.maxSpeedKmh * 10) / 10,
    avgSpeedKmh: Math.round(normalized.avgSpeedKmh * 10) / 10,
    pumpAccuracyPct:
      normalized.pumpAccuracyPct !== null ? Math.round(normalized.pumpAccuracyPct) : null,
    pumpCount: normalized.pumpCount,
    airTimeSec: Math.round(normalized.airTimeSec * 100) / 100,
    cleanLandings: normalized.cleanLandings,
    aLineCount: normalized.aLineCount,
    savedAt: Date.now(),
  };

  try {
    const storage = getStorage();
    if (!storage) return payload;
    storage.setItem(getStorageKey(trackId), JSON.stringify(payload));
    return payload;
  } catch {
    return null;
  }
}

/**
 * Loads Personal Best run telemetry from localStorage.
 * @param {string} trackId
 * @returns {object|null} Parsed telemetry record or null if missing/invalid.
 */
export function loadBestRunTelemetry(trackId) {
  try {
    const storage = getStorage();
    if (!storage) return null;
    const raw = storage.getItem(getStorageKey(trackId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;

    const finish = Number(parsed.finishTimeSec);
    return {
      trackId: String(parsed.trackId || trackId || 'default'),
      finishTimeSec: Number.isFinite(finish) && finish > 0 ? finish : null,
      speedProfile: normalizeSpeedProfile(parsed.speedProfile),
      sectorTimes: normalizeSectorTimes(parsed.sectorTimes),
      maxSpeedKmh: Math.max(0, finite(parsed.maxSpeedKmh, 0)),
      avgSpeedKmh: Math.max(0, finite(parsed.avgSpeedKmh, 0)),
      pumpAccuracyPct:
        parsed.pumpAccuracyPct !== null &&
        parsed.pumpAccuracyPct !== undefined &&
        Number.isFinite(Number(parsed.pumpAccuracyPct))
          ? clamp(Number(parsed.pumpAccuracyPct), 0, 100)
          : null,
      pumpCount: Math.max(0, Math.round(finite(parsed.pumpCount, 0))),
      airTimeSec: Math.max(0, finite(parsed.airTimeSec, 0)),
      cleanLandings: Math.max(0, Math.round(finite(parsed.cleanLandings, 0))),
      aLineCount: Math.max(0, Math.round(finite(parsed.aLineCount, 0))),
      savedAt: finite(parsed.savedAt, 0),
    };
  } catch {
    return null;
  }
}

function formatTimeSec(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(Number(sec))) {
    return '--.--s';
  }
  return `${Number(sec).toFixed(2)}s`;
}

function formatDeltaSec(delta) {
  if (delta === null || delta === undefined || !Number.isFinite(Number(delta))) {
    return null;
  }
  const n = Number(delta);
  const abs = Math.abs(n);
  if (abs < 0.005) {
    return { text: '±0.00s', cls: 'is-even' };
  }
  if (n < 0) {
    return { text: `-${abs.toFixed(2)}s`, cls: 'is-faster' };
  }
  return { text: `+${abs.toFixed(2)}s`, cls: 'is-slower' };
}

function buildChartSvg(curProfile, pbProfile) {
  const plotW = CHART_W - PAD_L - PAD_R;
  const plotH = CHART_H - PAD_T - PAD_B;
  const baseY = PAD_T + plotH;

  const allValues = [];
  if (curProfile) allValues.push(...curProfile);
  if (pbProfile) allValues.push(...pbProfile);
  const peak = allValues.length > 0 ? Math.max(...allValues) : 90;
  const maxScale = Math.max(96, Math.ceil((peak + 6) / 10) * 10);

  const xAt = (idx, len) => {
    if (len <= 1) return PAD_L;
    return PAD_L + (idx / (len - 1)) * plotW;
  };
  const yAt = (spd) => {
    const ratio = clamp(spd / maxScale, 0, 1);
    return baseY - ratio * plotH;
  };

  const toLinePath = (profile) =>
    profile
      .map((spd, i) => {
        const x = xAt(i, profile.length).toFixed(1);
        const y = yAt(spd).toFixed(1);
        return `${i === 0 ? 'M' : 'L'}${x},${y}`;
      })
      .join(' ');

  const toAreaPath = (profile) => {
    const line = toLinePath(profile);
    const lastX = xAt(profile.length - 1, profile.length).toFixed(1);
    const firstX = xAt(0, profile.length).toFixed(1);
    return `${line} L${lastX},${baseY.toFixed(1)} L${firstX},${baseY.toFixed(1)} Z`;
  };

  const gradId = `pink-tel-grad-${++_gradSeq}`;

  const gridLines = GRID_SPEEDS.filter((g) => g <= maxScale)
    .map((g) => {
      const y = yAt(g).toFixed(1);
      return `<g class="pink-tel-grid-row">
        <line x1="${PAD_L}" y1="${y}" x2="${CHART_W - PAD_R}" y2="${y}" class="pink-tel-grid-line" stroke="rgba(255,255,255,0.12)" stroke-width="1" stroke-dasharray="2 3" />
        <text x="${PAD_L - 4}" y="${(Number(y) + 3).toFixed(1)}" text-anchor="end" class="pink-tel-axis-label" fill="rgba(255,255,255,0.5)" font-size="8">${g}</text>
      </g>`;
    })
    .join('');

  const pbSvg = pbProfile
    ? `<path d="${toLinePath(pbProfile)}" fill="none" stroke="#4fd1ff" stroke-width="1.5" stroke-dasharray="4 3" stroke-linecap="round" stroke-linejoin="round" class="pink-tel-line-pb" opacity="0.9" />`
    : '';

  const curSvg = curProfile
    ? `<path d="${toAreaPath(curProfile)}" fill="url(#${gradId})" class="pink-tel-area-cur" />
       <path d="${toLinePath(curProfile)}" fill="none" stroke="#ff4f9a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="pink-tel-line-cur" />`
    : `<text x="${(PAD_L + plotW / 2).toFixed(1)}" y="${(PAD_T + plotH / 2 + 3).toFixed(1)}" text-anchor="middle" fill="rgba(255,255,255,0.45)" font-size="9" class="pink-tel-chart-empty">Нет данных телеметрии</text>`;

  return `<svg class="pink-tel-svg" viewBox="0 0 ${CHART_W} ${CHART_H}" preserveAspectRatio="none" role="img" aria-label="График скорости по дистанции, км/ч">
    <defs>
      <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#ff4f9a" stop-opacity="0.38" />
        <stop offset="100%" stop-color="#ff4f9a" stop-opacity="0.02" />
      </linearGradient>
    </defs>
    ${gridLines}
    <text x="${PAD_L - 4}" y="${(CHART_H - 3).toFixed(1)}" text-anchor="end" class="pink-tel-axis-unit" fill="rgba(255,255,255,0.38)" font-size="7">км/ч</text>
    <text x="${PAD_L}" y="${(CHART_H - 3).toFixed(1)}" text-anchor="start" class="pink-tel-axis-label" fill="rgba(255,255,255,0.4)" font-size="7">СТАРТ</text>
    <text x="${(PAD_L + plotW * 0.5).toFixed(1)}" y="${(CHART_H - 3).toFixed(1)}" text-anchor="middle" class="pink-tel-axis-label" fill="rgba(255,255,255,0.4)" font-size="7">50%</text>
    <text x="${CHART_W - PAD_R}" y="${(CHART_H - 3).toFixed(1)}" text-anchor="end" class="pink-tel-axis-label" fill="rgba(255,255,255,0.4)" font-size="7">ФИНИШ</text>
    ${pbSvg}
    ${curSvg}
  </svg>`;
}

function buildSectorStripHtml(cur, pb) {
  const pbSectors = pb && Array.isArray(pb.sectorTimes) ? pb.sectorTimes : null;
  const curSectors = cur.sectorTimes;
  const labels = ['S1', 'S2', 'S3'];

  const sectorCells = labels.map((label, idx) => {
    const val = curSectors ? curSectors[idx] : null;
    const pbVal = pbSectors ? pbSectors[idx] : null;
    const delta = val !== null && pbVal !== null ? formatDeltaSec(val - pbVal) : null;
    return `<div class="pink-tel-sector">
      <span class="pink-tel-sector-label">${label}</span>
      <span class="pink-tel-sector-time">${formatTimeSec(val)}</span>
      ${delta ? `<span class="pink-tel-sector-delta ${delta.cls}">${delta.text}</span>` : '<span class="pink-tel-sector-delta is-none">—</span>'}
    </div>`;
  });

  const pbFinish = pb && Number.isFinite(Number(pb.finishTimeSec)) ? Number(pb.finishTimeSec) : null;
  const finishDelta =
    cur.finishTimeSec !== null && pbFinish !== null
      ? formatDeltaSec(cur.finishTimeSec - pbFinish)
      : null;

  sectorCells.push(`<div class="pink-tel-sector pink-tel-sector--finish">
    <span class="pink-tel-sector-label">ФИНИШ</span>
    <span class="pink-tel-sector-time">${formatTimeSec(cur.finishTimeSec)}</span>
    ${finishDelta ? `<span class="pink-tel-sector-delta ${finishDelta.cls}">${finishDelta.text}</span>` : '<span class="pink-tel-sector-delta is-none">—</span>'}
  </div>`);

  return `<div class="pink-tel-sectors">${sectorCells.join('')}</div>`;
}

/**
 * Renders the Finish-Screen Run Analytics widget HTML.
 * @param {object} params
 * @param {string} [params.trackId]
 * @param {number} [params.finishTimeSec]
 * @param {object} [params.analytics]
 * @param {object|null} [params.pbTelemetry]
 * @param {boolean} [params.isNewBest]
 * @returns {string} Semantic HTML string using `.pink-tel-*` CSS classes.
 */
export function renderFinishTelemetryHTML({
  trackId = 'default',
  finishTimeSec = null,
  analytics = {},
  pbTelemetry = null,
  isNewBest = false,
} = {}) {
  const cur = normalizeAnalytics(analytics, finishTimeSec);
  const pb = pbTelemetry && typeof pbTelemetry === 'object' ? pbTelemetry : null;
  const pbProfile = pb ? normalizeSpeedProfile(pb.speedProfile) : null;
  const hasPb = Boolean(pbProfile || (pb && pb.sectorTimes) || (pb && Number.isFinite(Number(pb.finishTimeSec))));

  const maxSpdText = cur.maxSpeedKmh > 0 ? cur.maxSpeedKmh.toFixed(1) : '—';
  const avgSpdText = cur.avgSpeedKmh > 0 ? cur.avgSpeedKmh.toFixed(1) : '—';
  const pumpPctText =
    cur.pumpAccuracyPct !== null ? `${Math.round(cur.pumpAccuracyPct)}%` : '—';
  const pumpSubText = `${cur.pumpCount} памп.`;
  const airText = `${cur.airTimeSec.toFixed(1)} сек`;
  const airSubText = `Чисто: ${cur.cleanLandings} · A-Line: ${cur.aLineCount}`;

  const badgeHtml = isNewBest
    ? '<span class="pink-tel-badge pink-tel-badge--pb">НОВЫЙ РЕКОРД</span>'
    : !hasPb
      ? '<span class="pink-tel-badge pink-tel-badge--first">ПЕРВЫЙ ЗАЕЗД</span>'
      : '';

  const pbLegendHtml = pbProfile
    ? `<span class="pink-tel-legend-item pink-tel-legend-item--pb"><i class="pink-tel-swatch pink-tel-swatch--pb"></i>ЛР</span>`
    : '';

  const safeTrackId = escapeHtml(trackId || 'default');

  return `<section class="pink-tel-root" data-track-id="${safeTrackId}">
  <div class="pink-tel-header">
    <div class="pink-tel-title-wrap">
      <span class="pink-tel-title">ТЕЛЕМЕТРИЯ ЗАЕЗДА</span>
      ${badgeHtml}
    </div>
    <div class="pink-tel-legend">
      <span class="pink-tel-legend-item pink-tel-legend-item--cur"><i class="pink-tel-swatch pink-tel-swatch--cur"></i>Заезд</span>
      ${pbLegendHtml}
    </div>
  </div>

  <div class="pink-tel-chart-wrap">
    ${buildChartSvg(cur.speedProfile, pbProfile)}
  </div>

  ${buildSectorStripHtml(cur, pb)}

  <div class="pink-tel-metrics">
    <div class="pink-tel-card">
      <span class="pink-tel-card-label">Макс. скорость</span>
      <span class="pink-tel-card-value">${maxSpdText} <small>км/ч</small></span>
    </div>
    <div class="pink-tel-card">
      <span class="pink-tel-card-label">Средняя</span>
      <span class="pink-tel-card-value">${avgSpdText} <small>км/ч</small></span>
    </div>
    <div class="pink-tel-card">
      <span class="pink-tel-card-label">Точность пампа</span>
      <span class="pink-tel-card-value">${pumpPctText}</span>
      <span class="pink-tel-card-sub">${pumpSubText}</span>
    </div>
    <div class="pink-tel-card">
      <span class="pink-tel-card-label">В воздухе / Чистые</span>
      <span class="pink-tel-card-value">${airText}</span>
      <span class="pink-tel-card-sub">${airSubText}</span>
    </div>
  </div>
</section>`;
}
