// ============================================================================
// APEX DH-29 // ALPINE TELEMETRY
// PinkTrailUI — Matte Alpine Motorsport HUD, Pause Menu & Ergonomic Touch
// Pure ES module, ZERO external dependencies, ZERO raw emojis.
// ============================================================================

import {
  renderFinishTelemetryHTML,
  saveBestRunTelemetry,
  loadBestRunTelemetry,
} from './FinishTelemetryWidget.js';

const STEER_DEADZONE = 0.08;
const STEER_MAX_OFFSET = 60; // px inside 176px pad with 40px thumb

const DEFAULT_GOLD_THRESHOLD_SEC = 43.5;
const DEFAULT_SILVER_THRESHOLD_SEC = 52.0;

const BIKE_MARKER_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 32 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <circle cx="7.5" cy="17.5" r="5" stroke="currentColor" stroke-width="2.1"/>
  <circle cx="24.5" cy="17.5" r="5" stroke="currentColor" stroke-width="2.1"/>
  <path d="M7.5 17.5L13.5 9.5H20.5L24.5 17.5M13.5 9.5L16.5 17.5H7.5M19.5 6.5H23M16.5 17.5L20.5 9.5" stroke="#e04a82" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="15" cy="5.2" r="2.1" fill="currentColor"/>
</svg>`.trim();

const FINISH_FLAG_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M3 16V2.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
  <path d="M3.5 3H14.5V10.5H3.5V3Z" stroke="currentColor" stroke-width="1.2" fill="rgba(255,255,255,0.16)"/>
  <rect x="3.5" y="3" width="3.66" height="2.5" fill="currentColor"/>
  <rect x="10.83" y="3" width="3.66" height="2.5" fill="currentColor"/>
  <rect x="7.16" y="5.5" width="3.66" height="2.5" fill="currentColor"/>
  <rect x="3.5" y="8" width="3.66" height="2.5" fill="currentColor"/>
  <rect x="10.83" y="8" width="3.66" height="2.5" fill="currentColor"/>
</svg>`.trim();

const CAMERA_ICON_SVG = `
<svg class="pink-svg-icon pink-camera-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h2l1.4-2h4.2l1.4 2h2A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-8Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>
  <circle cx="12" cy="12.5" r="3.2" stroke="#e04a82" stroke-width="1.9"/>
</svg>`.trim();

const PAUSE_ICON_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect x="6.5" y="5" width="4" height="14" rx="1.4" fill="currentColor"/>
  <rect x="13.5" y="5" width="4" height="14" rx="1.4" fill="#e04a82"/>
</svg>`.trim();

const RESET_ICON_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M4 12a8 8 0 1 0 2.34-5.66L4 8.68" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M4 4v4.7h4.7" stroke="#e04a82" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`.trim();

const AUDIO_ON_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M11 5L6 9H3v6h3l5 4V5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" fill="rgba(255,255,255,0.12)"/>
  <path d="M15.5 8.5a5 5 0 0 1 0 7" stroke="#e04a82" stroke-width="2" stroke-linecap="round"/>
  <path d="M18.8 5.8a9 9 0 0 1 0 12.4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
</svg>`.trim();

const AUDIO_OFF_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M11 5L6 9H3v6h3l5 4V5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
  <path d="M16 9l5 6M21 9l-5 6" stroke="#e04a82" stroke-width="2" stroke-linecap="round"/>
</svg>`.trim();

const PHONE_ICON_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" stroke="currentColor" stroke-width="2"/>
  <path d="M10.5 18.2h3" stroke="#e04a82" stroke-width="2" stroke-linecap="round"/>
</svg>`.trim();

const CHEVRON_LEFT_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M12.5 4.5L7 10l5.5 5.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`.trim();

const CHEVRON_RIGHT_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M7.5 4.5L13 10l-5.5 5.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`.trim();

const JUMP_ICON_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M4 3.5h12" stroke="#dbe4ee" stroke-width="2" stroke-linecap="round"/>
  <path d="M10 16.5V7.2M6 10.8l4-4 4 4" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`.trim();

const BRAKE_ICON_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect x="5" y="5" width="10" height="10" rx="2" stroke="#f6c7b6" stroke-width="2" fill="rgba(217,83,79,0.34)"/>
</svg>`.trim();

const GAS_ICON_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M5 13.5l5-7 5 7" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M7 16h6" stroke="#e04a82" stroke-width="2" stroke-linecap="round"/>
</svg>`.trim();

const PUMP_ICON_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M4.5 7.5l5.5 5.5 5.5-5.5" stroke="#10b981" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M5 15.5h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
</svg>`.trim();

const DRIFT_ICON_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M4 14.5c3-1 3.5-8 6.5-8s3.5 7 5.5 7" stroke="#f59e0b" stroke-width="2.1" stroke-linecap="round"/>
</svg>`.trim();

const SETTINGS_ICON_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <circle cx="12" cy="12" r="3.2" stroke="#e04a82" stroke-width="2"/>
  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`.trim();

const CONTROLS_ICON_SVG = `
<svg class="pink-svg-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect x="2.5" y="6" width="19" height="12" rx="2.5" stroke="currentColor" stroke-width="1.9"/>
  <path d="M6.5 10h2M10.5 10h3M15.5 10h2M6.5 13.8h1.5M10 13.8h4M16 13.8h1.5" stroke="#e04a82" stroke-width="1.9" stroke-linecap="round"/>
</svg>`.trim();

const CHEVRON_START_SVG = `
<svg class="pink-svg-icon pink-cta-chevron" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M4.5 4.5L10 10l-5.5 5.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" opacity="0.6"/>
  <path d="M10.5 4.5L16 10l-5.5 5.5" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`.trim();

const SETTINGS_STORAGE_KEY = 'apex_dh29_settings_v1';

const DEFAULT_SETTINGS = Object.freeze({
  quality: 'high',       // 'low' | 'medium' | 'high' | 'ultra'
  shadows: true,         // boolean
  postProcess: true,     // boolean (true on medium/high/ultra, false on low)
  fov: 78,               // 65..105
  showFps: false,        // boolean
  masterVolume: 85,      // 0..100
  natureVolume: 75,      // 0..100
  bikeVolume: 90,        // 0..100
  cameraMode: 'fpv',     // 'fpv' | 'chase'
  steerSensitivity: 100, // 50..150
  ghostEnabled: true,    // boolean
  autoGas: false,        // boolean
  touchMode: 'auto',     // 'auto' | 'show' | 'hide'
});

function sanitizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const quality =
    src.quality === 'low' ||
    src.quality === 'medium' ||
    src.quality === 'high' ||
    src.quality === 'ultra'
      ? src.quality
      : DEFAULT_SETTINGS.quality;
  const cameraMode = src.cameraMode === 'chase' || src.cameraMode === 'third' || src.cameraMode === '3rd'
    ? 'chase'
    : 'fpv';
  const touchMode = src.touchMode === 'show' || src.touchMode === 'hide' || src.touchMode === 'auto'
    ? src.touchMode
    : DEFAULT_SETTINGS.touchMode;
  const num = (v, min, max, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? clamp(Math.round(n), min, max) : fallback;
  };
  return {
    quality,
    shadows: typeof src.shadows === 'boolean' ? src.shadows : DEFAULT_SETTINGS.shadows,
    postProcess: typeof src.postProcess === 'boolean' ? src.postProcess : (quality !== 'low'),
    fov: num(src.fov, 65, 105, DEFAULT_SETTINGS.fov),
    showFps: typeof src.showFps === 'boolean' ? src.showFps : DEFAULT_SETTINGS.showFps,
    masterVolume: num(src.masterVolume, 0, 100, DEFAULT_SETTINGS.masterVolume),
    natureVolume: num(src.natureVolume, 0, 100, DEFAULT_SETTINGS.natureVolume),
    bikeVolume: num(src.bikeVolume, 0, 100, DEFAULT_SETTINGS.bikeVolume),
    cameraMode,
    steerSensitivity: num(src.steerSensitivity, 50, 150, DEFAULT_SETTINGS.steerSensitivity),
    ghostEnabled: typeof src.ghostEnabled === 'boolean' ? src.ghostEnabled : DEFAULT_SETTINGS.ghostEnabled,
    autoGas: typeof src.autoGas === 'boolean' ? src.autoGas : DEFAULT_SETTINGS.autoGas,
    touchMode,
  };
}

function detectDefaultQuality() {
  if (typeof window === 'undefined') return 'high';
  try {
    const isCoarse =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    const isNarrow = Number.isFinite(window.innerWidth) && window.innerWidth < 900;
    return isCoarse || isNarrow ? 'medium' : 'high';
  } catch {
    return 'high';
  }
}

function getDefaultSettings() {
  const quality = detectDefaultQuality();
  return {
    ...DEFAULT_SETTINGS,
    quality,
    postProcess: quality !== 'low',
  };
}

function loadSettings() {
  if (typeof window === 'undefined' || !window.localStorage) {
    return getDefaultSettings();
  }
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return getDefaultSettings();
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return getDefaultSettings();
  }
}

function saveSettings(settings) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {}
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function formatTime(seconds) {
  const s = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const centis = Math.floor((s - Math.floor(s)) * 100);
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  const cc = String(centis).padStart(2, '0');
  return `${mm}:${ss}.${cc}`;
}

function formatGoalTime(seconds) {
  const s = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  if (s >= 60) {
    const mins = Math.floor(s / 60);
    const rem = s - mins * 60;
    const secs = Math.floor(rem);
    const tenths = Math.floor((rem - secs) * 10 + 1e-6);
    return `${mins}:${String(secs).padStart(2, '0')}.${tenths}`;
  }
  return `${s.toFixed(1)} с`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function detectTouchDevice() {
  if (typeof window === 'undefined') return false;
  try {
    if (typeof window.matchMedia === 'function') {
      if (window.matchMedia('(pointer: coarse)').matches) return true;
      if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) return false;
    }
    return (
      'ontouchstart' in window ||
      (typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0)
    );
  } catch {
    return false;
  }
}

function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = (target.tagName || '').toUpperCase();
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    Boolean(target.isContentEditable)
  );
}

let _medalSvgCounter = 0;
let _elevSvgCounter = 0;

const MEDAL_ORDER = ['bronze', 'silver', 'gold', 'author'];
const MEDAL_RANKS = { none: 0, bronze: 1, silver: 2, gold: 3, author: 4 };
const MEDAL_SHORT_LABELS = {
  author: 'АВТОР',
  gold: 'ЗОЛОТО',
  silver: 'СЕРЕБРО',
  bronze: 'БРОНЗА',
  none: 'НЕТ',
};
const MEDAL_HERO_TITLES = {
  author: 'АВТОРСКОЕ ВРЕМЯ',
  gold: 'ЗОЛОТО',
  silver: 'СЕРЕБРО',
  bronze: 'БРОНЗА',
  none: 'ФИНИШ',
};

function _normalizeMedalTier(raw) {
  const t = String(raw || '').toLowerCase().trim();
  if (t === 'author' || t === 'gold' || t === 'silver' || t === 'bronze') return t;
  return 'none';
}

function _renderMedalSvg(tierRaw, size = 16) {
  const tier = _normalizeMedalTier(tierRaw);
  const s = Math.max(10, Math.round(Number(size) || 16));
  const id = `pmg-${++_medalSvgCounter}`;

  const palettes = {
    author: {
      c0: '#fdf2f8', c1: '#f472b6', c2: '#e04a82', c3: '#7c3aed', c4: '#4c1d95',
      rim: '#f5d0fe', wing: '#c084fc', core: '#ffffff', stroke: '#e879f9',
      sheen: 'rgba(244,114,182,0.55)',
    },
    gold: {
      c0: '#fef9c3', c1: '#facc15', c2: '#f59e0b', c3: '#d97706', c4: '#92400e',
      rim: '#fef08a', wing: '#fde047', core: '#fffbeb', stroke: '#fbbf24',
      sheen: 'rgba(253,224,71,0.45)',
    },
    silver: {
      c0: '#ffffff', c1: '#e2e8f0', c2: '#94a3b8', c3: '#64748b', c4: '#334155',
      rim: '#f1f5f9', wing: '#cbd5e1', core: '#f8fafc', stroke: '#cbd5e1',
      sheen: 'rgba(226,232,240,0.38)',
    },
    bronze: {
      c0: '#ffedd5', c1: '#fdba74', c2: '#c27849', c3: '#9a5228', c4: '#5c2d12',
      rim: '#fed7aa', wing: '#fb923c', core: '#fff7ed', stroke: '#d97745',
      sheen: 'rgba(251,146,60,0.34)',
    },
    none: {
      c0: '#475569', c1: '#334155', c2: '#1e293b', c3: '#0f172a', c4: '#0b0e14',
      rim: '#64748b', wing: '#475569', core: '#64748b', stroke: '#475569',
      sheen: 'rgba(148,163,184,0.12)',
    },
  };
  const p = palettes[tier];

  if (tier === 'none') {
    return (
      `<svg class="pink-medal-svg tier-none" width="${s}" height="${s}" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
      `<polygon points="16,2.5 27.5,9 27.5,23 16,29.5 4.5,23 4.5,9" stroke="${p.stroke}" stroke-width="2" fill="rgba(15,23,42,0.45)"/>` +
      `<polygon points="16,7.5 23,11.5 23,20.5 16,24.5 9,20.5 9,11.5" stroke="rgba(148,163,184,0.35)" stroke-width="1.2" fill="none"/>` +
      `</svg>`
    );
  }

  const authorExtras = tier === 'author'
    ? `<polygon points="16,1.2 29,8.7 29,23.3 16,30.8 3,23.3 3,8.7" stroke="url(#${id}-holo)" stroke-width="1.1" fill="none" opacity="0.85"/>` +
      `<path d="M16 6.2l2.1 4.1 4.5.6-3.3 3.1.8 4.4-4.1-2.1-4.1 2.1.8-4.4-3.3-3.1 4.5-.6L16 6.2Z" fill="${p.core}" opacity="0.96"/>`
    : `<path d="M10.2 17.4L16 21.6l5.8-4.2" stroke="${p.core}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<path d="M11.6 12.6L16 15.9l4.4-3.3" stroke="${p.core}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity="0.92"/>`;

  const defs =
    `<defs>` +
      `<linearGradient id="${id}-bg" x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">` +
        `<stop offset="0%" stop-color="${p.c0}"/>` +
        `<stop offset="28%" stop-color="${p.c1}"/>` +
        `<stop offset="56%" stop-color="${p.c2}"/>` +
        `<stop offset="82%" stop-color="${p.c3}"/>` +
        `<stop offset="100%" stop-color="${p.c4}"/>` +
      `</linearGradient>` +
      `<linearGradient id="${id}-inner" x1="16" y1="5" x2="16" y2="27" gradientUnits="userSpaceOnUse">` +
        `<stop offset="0%" stop-color="${p.c3}"/>` +
        `<stop offset="50%" stop-color="${p.c2}"/>` +
        `<stop offset="100%" stop-color="${p.c4}"/>` +
      `</linearGradient>` +
      `<linearGradient id="${id}-sheen" x1="6" y1="4" x2="26" y2="18" gradientUnits="userSpaceOnUse">` +
        `<stop offset="0%" stop-color="#ffffff" stop-opacity="0.65"/>` +
        `<stop offset="48%" stop-color="#ffffff" stop-opacity="0.08"/>` +
        `<stop offset="100%" stop-color="${p.sheen}" stop-opacity="0"/>` +
      `</linearGradient>` +
      (tier === 'author'
        ? `<linearGradient id="${id}-holo" x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">` +
            `<stop offset="0%" stop-color="#a78bfa"/>` +
            `<stop offset="50%" stop-color="#f472b6"/>` +
            `<stop offset="100%" stop-color="#38bdf8"/>` +
          `</linearGradient>`
        : '') +
    `</defs>`;

  return (
    `<svg class="pink-medal-svg tier-${tier}" width="${s}" height="${s}" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
      defs +
      // Outer faceted hex shield
      `<polygon points="16,2.2 27.6,8.9 27.6,23.1 16,29.8 4.4,23.1 4.4,8.9" fill="url(#${id}-bg)" stroke="${p.rim}" stroke-width="1.2"/>` +
      // Facet wings
      `<path d="M4.4 13.5L9.2 11.2V19.6L4.4 23.1Z" fill="${p.wing}" opacity="0.5"/>` +
      `<path d="M27.6 13.5L22.8 11.2V19.6L27.6 23.1Z" fill="${p.wing}" opacity="0.5"/>` +
      // Inner recessed crest
      `<polygon points="16,5.8 24.4,10.6 24.4,21.4 16,26.2 7.6,21.4 7.6,10.6" fill="url(#${id}-inner)" stroke="rgba(255,255,255,0.42)" stroke-width="0.9"/>` +
      // Center emblem (star for author, dual chevron wings for bronze/silver/gold)
      authorExtras +
      // Diagonal metallic sheen overlay
      `<polygon points="16,2.2 27.6,8.9 16,15.5 4.4,8.9" fill="url(#${id}-sheen)"/>` +
    `</svg>`
  );
}

function _renderTrackElevationSvg(trackId) {
  const id = String(trackId || '').toLowerCase();
  const gid = `pelev-${++_elevSvgCounter}`;

  let pathD;
  let fillD;
  let startY = 8;
  let endY = 36;

  if (id === 'serpent-pass') {
    // Stepped switchback ledges with berm terraces
    pathD = 'M4,7 L28,7 C38,7 42,15 56,15 L84,15 C95,15 99,24 114,24 L142,24 C154,24 159,32 174,32 L198,32 C206,32 210,36 216,36';
    startY = 7;
    endY = 36;
  } else if (id === 'black-snake') {
    // Aggressive steep drops & technical chutes
    pathD = 'M4,5 L20,6 C30,7 36,19 48,20 L66,18 C76,17 82,29 94,30 L112,26 C122,24 130,36 146,35 L164,31 C176,29 184,39 200,39 L216,39';
    startY = 5;
    endY = 39;
  } else {
    // roseline-classic (default): smooth flowing rollers & tabletops
    pathD = 'M4,9 C24,9 36,14 54,13 C72,12 82,19 102,18 C122,17 132,24 152,23 C172,22 184,31 200,32 C208,33 212,35 216,35';
    startY = 9;
    endY = 35;
  }
  fillD = `${pathD} L216,44 L4,44 Z`;

  return (
    `<div class="pink-track-elev-wrap" aria-hidden="true">` +
      `<svg class="pink-track-elev-svg" viewBox="0 0 220 44" preserveAspectRatio="none" fill="none" xmlns="http://www.w3.org/2000/svg">` +
        `<defs>` +
          `<linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="44" gradientUnits="userSpaceOnUse">` +
            `<stop offset="0%" stop-color="#e04a82" stop-opacity="0.34"/>` +
            `<stop offset="100%" stop-color="#e04a82" stop-opacity="0.0"/>` +
          `</linearGradient>` +
        `</defs>` +
        `<line x1="0" y1="15" x2="220" y2="15" stroke="rgba(255,255,255,0.06)" stroke-width="1" stroke-dasharray="3 4"/>` +
        `<line x1="0" y1="29" x2="220" y2="29" stroke="rgba(255,255,255,0.06)" stroke-width="1" stroke-dasharray="3 4"/>` +
        `<path d="${fillD}" fill="url(#${gid})"/>` +
        `<path d="${pathD}" stroke="#e04a82" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<circle cx="4" cy="${startY}" r="2.6" fill="#ffffff" stroke="#e04a82" stroke-width="1.2"/>` +
        `<circle cx="216" cy="${endY}" r="2.6" fill="#e04a82" stroke="#ffffff" stroke-width="1.1"/>` +
      `</svg>` +
    `</div>`
  );
}

export class PinkTrailUI {
  constructor(callbacks = {}) {
    const opts = callbacks && typeof callbacks === 'object' ? callbacks : {};
    this.callbacks = opts;
    this._onUiSound = typeof opts.onUiSound === 'function' ? opts.onUiSound : null;
    this._lastBonusUiSoundAt = 0;
    this._disposed = false;

    // Track catalog & active track selection (v19)
    this._tracks = Array.isArray(opts.tracks)
      ? opts.tracks.filter((t) => t && typeof t === 'object' && t.id)
      : [];
    this._onSelectTrack = typeof opts.onSelectTrack === 'function' ? opts.onSelectTrack : null;
    this._activeTrackId = typeof opts.activeTrackId === 'string' && opts.activeTrackId
      ? opts.activeTrackId
      : (this._tracks[0]?.id || 'roseline-classic');
    this._activeTrackConfig =
      this._tracks.find((t) => t.id === this._activeTrackId) ||
      this._tracks[0] ||
      null;

    // Configurable medal thresholds (active track config > constructor override > legacy default)
    this._goldThresholdSec =
      Number.isFinite(opts.goldThresholdSec) && opts.goldThresholdSec > 0
        ? opts.goldThresholdSec
        : (Number.isFinite(this._activeTrackConfig?.goldSec) && this._activeTrackConfig.goldSec > 0
            ? this._activeTrackConfig.goldSec
            : DEFAULT_GOLD_THRESHOLD_SEC);
    this._silverThresholdSec =
      Number.isFinite(opts.silverThresholdSec) && opts.silverThresholdSec > 0
        ? opts.silverThresholdSec
        : (Number.isFinite(this._activeTrackConfig?.silverSec) && this._activeTrackConfig.silverSec > 0
            ? this._activeTrackConfig.silverSec
            : DEFAULT_SILVER_THRESHOLD_SEC);

    // Load persisted settings
    this._settings = loadSettings();
    this._settingsOpen = false;
    this._settingsTab = 'graphics'; // 'graphics' | 'audio' | 'controls'
    this._preLowShadows = Boolean(this._settings.shadows);
    this._settingsPrevFocus = null;
    this._controlsOpen = false;
    this._controlsPrevFocus = null;
    this._pausePrevFocus = null;

    // Input state
    this._keys = new Set();
    this._keySteerSmoothed = 0;
    this._lastInputTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this._inputScratch = {
      steer: 0,
      pedal: false,
      brake: 0,
      brakeFront: 0,
      brakeRear: 0,
      drift: false,
      pump: false,
      hop: false,
      pumpHold: false,
      manual: false,
      autoGas: Boolean(this._settings.autoGas),
    };
    this._lastVignetteOpacity = '0';

    // Multi-touch pointer tracking (relative touch-down anchor steering)
    this._steerPointerId = null;
    this._steerAnchorX = null;
    this._steerPadRect = null;
    this._steerValue = 0;
    this._touchPedalIds = new Set();
    this._touchBrakeIds = new Set();
    this._touchJumpIds = new Set();
    this._touchPumpIds = new Set();
    this._touchDriftIds = new Set();
    this._autoGas = Boolean(this._settings.autoGas);

    // UI state
    this._isTouchDevice = detectTouchDevice();
    this._touchMode = this._settings.touchMode; // 'auto' | 'show' | 'hide'
    this._touchVisible =
      this._touchMode === 'show'
        ? true
        : this._touchMode === 'hide'
          ? false
          : this._isTouchDevice;
    this._isMuted = false;
    this._isPaused = false;
    this._photoModeActive = false;
    this._photoUiHidden = false;
    this._photoHudWasHidden = true;
    this._photoPreset = 'hero';
    this._photoParams = { preset: 'hero', fov: 50, rollDeg: 0, distance: 4.5 };
    this._cameraMode = this._settings.cameraMode;
    this._lastCameraModeLabel = null;
    this._lastFlowMultiplier = 1;
    this._lastFlowVisible = null;
    this._lastFlowLabel = '';
    this._lastFlowScoreText = '';
    this._lastFlowDecayScale = '';
    this._lastFlowTier = '';
    this._flowPulseTimer = null;
    this._flowRafId = 0;

    // 60 Hz HUD DOM write caches
    this._lastTimeText = '';
    this._lastSpeedText = '';
    this._lastProgressScale = '';
    this._lastBikeMarkerX = '';
    this._lastPreloadVisible = null;
    this._lastPreloadScale = '';
    this._lastPreloadLabel = '';
    this._lastPreloadMode = '';
    this._lastStaminaScale = '';
    this._lastStaminaFull = null;
    this._lastStaminaDraining = null;
    this._lastStaminaLow = null;
    this._lastManualVisible = null;
    this._lastManualScale = '';
    this._lastManualZone = '';
    this._lastManualStumble = null;
    this._lastSuspFScale = '';
    this._lastSuspRScale = '';
    this._lastSuspBottomOut = null;
    this._lastBrakeFScale = '';
    this._lastBrakeRScale = '';
    this._lastFrontWashout = null;
    this._lastRearLock = null;
    this._lastWobbleVisible = null;
    this._lastWobbleScale = '';
    this._lastWobbleText = '';
    this._lastSteerDx = '';
    this._lastSteerLeft = null;
    this._lastSteerRight = null;
    this._lastSteerAriaVal = '';
    this._lastSurfaceKey = '';
    this._lastCasingSeq = 0;
    this._lastLandingType = 'none';
    this._lastSplitChoiceSeq = 0;
    this._lastV36CalloutAt = 0;
    this._lastAirGaugeVisible = null;
    this._lastAirTargetRot = '';
    this._lastAirBikeRot = '';
    this._lastAirMatched = null;
    this._lastAirScrub = null;

    // Callout re-trigger tracking (supports repeated identical callouts)
    this._lastCalloutText = '';
    this._lastCalloutToken = undefined;
    this._calloutCounter = 0;
    this._calloutActive = false;
    this._calloutTimer = null;
    this._splitTimer = null;
    this._splitBannerTimer = null;
    this._calloutRafId = 0;
    this._splitRafId = 0;
    this._splitBannerRafId = 0;
    this._recordsByTrack = opts.recordsByTrack && typeof opts.recordsByTrack === 'object' ? { ...opts.recordsByTrack } : {};

    // Crash overlay state & memoized text caches (zero layout thrash)
    this._crashVisible = false;
    this._lastCrashReasonText = '';
    this._lastCrashDistText = '';
    this._lastCrashCountdownText = '';

    // DOM refs
    this.els = {};
    this._boundListeners = [];

    // Optional personal best displayed on Start Screen target goal line
    const initBest = Number(
      opts.bestTimeSec ?? opts.pbSec ?? opts.pbTimeSec ?? opts.personalBestSec
    );
    this._bestTimeSec = Number.isFinite(initBest) && initBest > 0 ? initBest : null;

    if (typeof document !== 'undefined') {
      this._ensureDOM();
      this._bindEvents();
      if (this.els.hud) {
        this.els.hud.classList.toggle('is-touch-device', this._isTouchDevice);
      }
      this._applyDesktopTouchVisibility();
      this.setCameraModeLabel(this._cameraMode);
      this.setMuted(this._isMuted);
      this.setTouchVisible(this._touchVisible);
      this._updateTouchPrefLabel();
      this._syncAutoGasUI();
      this._syncSettingsUI();
      this._applyFpsVisibility();
      this._renderTrackSelector();
      if (this._activeTrackConfig) {
        this.setActiveTrack(this._activeTrackConfig, this._bestTimeSec);
      } else {
        this._renderStartGoal();
      }
    }
  }

  _applyDesktopTouchVisibility() {
    const forced = this._touchMode === 'show';
    const show = this._isTouchDevice || forced;
    const displayVal = show ? '' : 'none';
    if (this.els.hud) {
      this.els.hud.classList.toggle('touch-forced', forced);
    }
    if (this.els.touchPrefBtn) {
      this.els.touchPrefBtn.style.display = displayVal;
    }
    if (this.els.btnTouch) {
      this.els.btnTouch.style.display = displayVal;
    }
  }

  _addListener(target, type, handler, options) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, handler, options);
    this._boundListeners.push({ target, type, handler, options });
  }

  _ensureDOM() {
    const body = document.body;
    if (!body) return;

    // 1. AAA Downhill Start Overlay (Wide-Open Center Showcase)
    let startOverlay = document.getElementById('pink-start-overlay');
    if (!startOverlay) {
      startOverlay = document.createElement('div');
      startOverlay.id = 'pink-start-overlay';
      startOverlay.innerHTML = `
        <div class="pink-start-topbar">
          <div class="pink-hero-brand">
            <div class="pink-hero-kicker">АЛЬПЫ // КУБОК МИРА DH</div>
            <h1 class="pink-hero-title">APEX <span class="pink-accent">DH-29</span></h1>
            <p id="pink-hero-subtitle" class="pink-hero-subtitle">Скоростной спуск по альпийской трассе: контруклоны, дропы и чистый флоу.</p>
            <div id="pink-start-goal" class="pink-start-goal pink-tabular" aria-label="Целевое время"></div>
          </div>
          <div class="pink-start-utilities">
            <button type="button" id="pink-start-controls-btn" class="pink-util-btn" aria-label="Управление">
              ${CONTROLS_ICON_SVG}
              <span>УПРАВЛЕНИЕ</span>
            </button>
            <button type="button" id="pink-start-settings-btn" class="pink-util-btn pink-settings-trigger-btn" aria-label="Настройки">
              ${SETTINGS_ICON_SVG}
              <span>НАСТРОЙКИ</span>
            </button>
            <button type="button" id="pink-touch-pref-btn" class="pink-util-btn pink-touch-pref-btn">
              ${PHONE_ICON_SVG}
              <span id="pink-touch-pref-text">Сенсор: Авто</span>
            </button>
          </div>
        </div>
        <div class="pink-start-dock">
          <div id="pink-track-selector" class="pink-track-selector pink-hidden" aria-label="Выбор трассы">
            <div class="pink-track-selector-label">ВЫБОР ТРАССЫ</div>
            <div id="pink-track-grid" class="pink-track-grid" role="group" aria-label="Трассы"></div>
          </div>
          <div class="pink-start-cta-wrap">
            <button type="button" id="pink-start-btn" class="pink-cta-btn">
              <span>ПОЕХАЛИ</span>
              ${CHEVRON_START_SVG}
            </button>
            <div class="pink-start-hint">Enter / Space — старт</div>
          </div>
        </div>
      `;
      body.appendChild(startOverlay);
    }

    // 2. Live Racing HUD — 3-Column Non-Overlapping Top Bar + Telemetry
    let hud = document.getElementById('pink-hud');
    if (!hud) {
      hud = document.createElement('div');
      hud.id = 'pink-hud';
      hud.className = 'pink-hidden';
      hud.innerHTML = `
        <div id="pink-speed-vignette" class="pink-speed-vignette" aria-hidden="true"></div>
        <div class="pink-hud-top-bar">
          <div class="pink-hud-tl">
            <div class="pink-hud-tl-row">
              <div id="pink-hud-time" class="pink-timer-value pink-tabular">00:00.00</div>
              <div id="pink-hud-speed-inline" class="pink-speed-inline pink-tabular" aria-label="Скорость">
                <div id="pink-hud-speed-inline-wrap" class="pink-speed-inline-top">
                  <span id="pink-hud-speed-inline-val" class="pink-speed-inline-val">0</span>
                  <span class="pink-speed-inline-unit">км/ч</span>
                </div>
                <div id="pink-hud-stamina-inline-wrap" class="pink-stamina-inline-wrap" aria-hidden="true">
                  <div id="pink-hud-stamina-inline-fill" class="pink-stamina-inline-fill"></div>
                </div>
              </div>
              <div id="pink-brake-widget-inline" class="pink-brake-widget pink-brake-widget-inline" aria-label="Раздельное торможение">
                <div id="pink-brake-col-f-inline" class="pink-brake-col">
                  <div class="pink-brake-track">
                    <div id="pink-brake-fill-f-inline" class="pink-brake-fill"></div>
                  </div>
                  <span id="pink-brake-lbl-f-inline" class="pink-brake-lbl">ПЕР</span>
                </div>
                <div id="pink-brake-col-r-inline" class="pink-brake-col">
                  <div class="pink-brake-track">
                    <div id="pink-brake-fill-r-inline" class="pink-brake-fill"></div>
                  </div>
                  <span id="pink-brake-lbl-r-inline" class="pink-brake-lbl">ЗАД</span>
                </div>
              </div>
              <div id="pink-flow-chip-inline" class="pink-flow-chip pink-flow-chip-inline pink-tabular pink-hidden" aria-label="Множитель флоу">
                <span class="pink-flow-head">
                  <span id="pink-flow-val-inline" class="pink-flow-val">x1</span>
                  <span id="pink-flow-score-inline" class="pink-flow-score pink-hidden">0</span>
                </span>
                <div class="pink-flow-decay-track" aria-hidden="true">
                  <div id="pink-flow-decay-fill-inline" class="pink-flow-decay-fill"></div>
                </div>
              </div>
            </div>
            <div id="pink-pace-pill" class="pink-pace-pill pink-tabular is-hidden" aria-label="Целевой темп">
              <span class="pink-pace-medal-icon" aria-hidden="true"></span>
              <span class="pink-pace-label"></span>
              <span class="pink-pace-time"></span>
            </div>
            <div class="pink-hud-tl-meta">
              <div id="pink-split-delta" class="pink-split-delta pink-tabular" aria-live="polite"></div>
              <div id="pink-fps-badge" class="pink-fps-badge pink-tabular pink-hidden" aria-label="FPS">-- FPS</div>
            </div>
          </div>

          <div class="pink-hud-tc">
            <div class="pink-progress-bar-wrap" aria-label="Прогресс трассы">
              <div id="pink-progress-track" class="pink-progress-track">
                <div id="pink-hud-progress-fill" class="pink-progress-fill"></div>
                <div class="pink-progress-tick pink-progress-pip" data-sector="1" style="left:25%" aria-hidden="true"></div>
                <div class="pink-progress-tick pink-progress-pip" data-sector="2" style="left:50%" aria-hidden="true"></div>
                <div class="pink-progress-tick pink-progress-pip" data-sector="3" style="left:75%" aria-hidden="true"></div>
                <div id="pink-hud-bike-marker-rail" class="pink-progress-marker-rail" aria-hidden="true">
                  <div id="pink-hud-bike-marker" aria-hidden="true">${BIKE_MARKER_SVG}</div>
                </div>
              </div>
              <div class="pink-progress-flag" aria-hidden="true">${FINISH_FLAG_SVG}</div>
            </div>
            <div id="pink-preload-wrap" class="pink-preload-wrap" aria-label="Индикатор пампа и прыжка">
              <span id="pink-preload-label" class="pink-preload-label"></span>
              <div id="pink-preload-bar" class="pink-preload-bar">
                <div id="pink-preload-fill" class="pink-preload-fill"></div>
              </div>
            </div>
            <div id="pink-callout-pill" class="pink-callout-pill" aria-live="polite"></div>
            <div id="pink-surface-badge" class="pink-surface-badge" aria-live="polite"></div>
            <div id="pink-wobble-alert" class="pink-wobble-alert" aria-live="assertive" aria-hidden="true">
              <span id="pink-wobble-text" class="pink-wobble-text">ВОБЛИНГ // ПРИЖМИ (C)</span>
              <div class="pink-wobble-track" aria-hidden="true">
                <div id="pink-wobble-fill" class="pink-wobble-fill"></div>
              </div>
            </div>
          </div>

          <div class="pink-hud-tr">
            <button type="button" id="pink-btn-camera" class="pink-action-btn pink-btn-camera" title="Камера (V)">
              ${CAMERA_ICON_SVG}
              <span id="pink-camera-label" class="pink-camera-label">ВИД 1</span>
              <span id="pink-camera-short" class="pink-camera-short" aria-hidden="true">1</span>
            </button>
            <button type="button" id="pink-btn-reset" class="pink-action-btn is-icon-only" title="Сброс (R)" aria-label="Сброс">
              ${RESET_ICON_SVG}
            </button>
            <button type="button" id="pink-btn-audio" class="pink-action-btn is-icon-only" title="Звук (M)" aria-label="Звук">
              <span id="pink-audio-label">${AUDIO_ON_SVG}</span>
            </button>
            <button type="button" id="pink-btn-touch" class="pink-action-btn is-icon-only" title="Сенсорные кнопки" aria-label="Сенсорные кнопки">
              ${PHONE_ICON_SVG}
            </button>
            <button type="button" id="pink-btn-pause" class="pink-action-btn is-icon-only" title="Пауза (ESC)" aria-label="Пауза">
              ${PAUSE_ICON_SVG}
            </button>
          </div>
        </div>

        <div id="pink-split-banner" class="pink-split-banner pink-tabular" aria-live="polite" aria-atomic="true">
          <div class="pink-split-accent-bar" aria-hidden="true"></div>
          <div class="pink-split-header">
            <span class="pink-split-sector"></span>
            <span class="pink-split-ref"></span>
          </div>
          <div class="pink-split-main">
            <span class="pink-split-delta"></span>
            <span class="pink-split-raw"></span>
          </div>
          <div class="pink-split-spark" aria-hidden="true"></div>
        </div>

        <div class="pink-hud-bc">
          <div class="pink-bc-row">
            <div class="pink-bc-speed-col">
              <div id="pink-hud-speed" class="pink-speed-val pink-tabular">0</div>
              <div class="pink-speed-unit">км/ч</div>
            </div>
            <div id="pink-susp-widget" class="pink-susp-widget" aria-label="Ход подвески 200мм">
              <div class="pink-susp-col">
                <div class="pink-susp-track">
                  <div id="pink-susp-fill-f" class="pink-susp-fill"></div>
                </div>
                <span class="pink-susp-lbl">F</span>
              </div>
              <div class="pink-susp-col">
                <div class="pink-susp-track">
                  <div id="pink-susp-fill-r" class="pink-susp-fill"></div>
                </div>
                <span class="pink-susp-lbl">R</span>
              </div>
            </div>
            <div id="pink-brake-widget" class="pink-brake-widget" aria-label="Раздельное торможение">
              <div id="pink-brake-col-f" class="pink-brake-col">
                <div class="pink-brake-track">
                  <div id="pink-brake-fill-f" class="pink-brake-fill"></div>
                </div>
                <span id="pink-brake-lbl-f" class="pink-brake-lbl">ПЕР</span>
              </div>
              <div id="pink-brake-col-r" class="pink-brake-col">
                <div class="pink-brake-track">
                  <div id="pink-brake-fill-r" class="pink-brake-fill"></div>
                </div>
                <span id="pink-brake-lbl-r" class="pink-brake-lbl">ЗАД</span>
              </div>
            </div>
            <div id="pink-flow-chip" class="pink-flow-chip pink-tabular pink-hidden" aria-label="Множитель флоу">
              <span class="pink-flow-head">
                <span id="pink-flow-val" class="pink-flow-val">x1</span>
                <span id="pink-flow-score" class="pink-flow-score pink-hidden">0</span>
              </span>
              <div class="pink-flow-decay-track" aria-hidden="true">
                <div id="pink-flow-decay-fill" class="pink-flow-decay-fill"></div>
              </div>
            </div>
          </div>
          <div id="pink-hud-stamina-wrap" class="pink-stamina-wrap is-full" aria-label="Выносливость">
            <div id="pink-hud-stamina-fill" class="pink-stamina-fill"></div>
          </div>
        </div>
        <div id="pink-manual-bar" class="pink-manual-bar" aria-label="Баланс мануала">
          <span class="pink-manual-label">МАНУАЛ</span>
          <div class="pink-manual-track" aria-hidden="true">
            <div id="pink-manual-fill" class="pink-manual-fill"></div>
          </div>
        </div>
        <div id="pink-air-gauge" class="pink-air-gauge" aria-hidden="true">
          <div class="pink-air-horizon">
            <div id="pink-air-target-bar" class="pink-air-bar pink-air-bar-target"></div>
            <div id="pink-air-bike-bar" class="pink-air-bar pink-air-bar-bike"></div>
            <div class="pink-air-pivot"></div>
          </div>
          <span id="pink-air-scrub" class="pink-air-scrub">SCRUB</span>
        </div>
      `;
      body.appendChild(hud);
    }

    // 3. Pause Overlay (#pink-pause-overlay)
    let pauseOverlay = document.getElementById('pink-pause-overlay');
    if (!pauseOverlay) {
      pauseOverlay = document.createElement('div');
      pauseOverlay.id = 'pink-pause-overlay';
      pauseOverlay.className = 'pink-hidden';
      pauseOverlay.innerHTML = `
        <div class="pink-pause-card" role="dialog" aria-modal="true" aria-labelledby="pink-pause-title">
          <div class="pink-pause-kicker">APEX DH-29</div>
          <div id="pink-pause-track-name" class="pink-pause-track-name pink-hidden"></div>
          <h2 id="pink-pause-title" class="pink-pause-title">ПАУЗА</h2>
          <div class="pink-pause-actions">
            <button type="button" id="pink-pause-resume-btn" class="pink-cta-btn">ПРОДОЛЖИТЬ</button>
            <button type="button" id="pink-pause-photo-btn" class="pink-secondary-btn pink-photo-trigger-btn" data-action="photo-mode">
              ${CAMERA_ICON_SVG}
              <span>ФОТО-РЕЖИМ (P)</span>
            </button>
            <button type="button" id="pink-pause-settings-btn" class="pink-secondary-btn pink-settings-trigger-btn">
              ${SETTINGS_ICON_SVG}
              <span>НАСТРОЙКИ</span>
            </button>
            <button type="button" id="pink-pause-restart-btn" class="pink-secondary-btn">ЗАНОВО</button>
            <button type="button" id="pink-pause-menu-btn" class="pink-secondary-btn">В МЕНЮ</button>
          </div>
          <button type="button" id="pink-pause-touch-btn" class="pink-touch-pref-btn pink-pause-touch-btn">
            ${PHONE_ICON_SVG}
            <span id="pink-pause-touch-text">Сенсор: Авто</span>
          </button>
          <div class="pink-pause-hint">W — газ · S / ↓ — задний тормоз (занос) · F / E — передний тормоз (мощный) · Shift — дрифт · Q — мануал · C / Ctrl — памп · Space — прыжок · R — сброс +1.5 с · P — фото · ESC — продолжить</div>
        </div>
      `;
      body.appendChild(pauseOverlay);
    }

    // 4. Minimalist Finish Overlay (PB Badge + NO CRASH + Flow Score + Next-Medal Gap + Ghost + Sectors + Telemetry)
    let finishOverlay = document.getElementById('pink-finish-overlay');
    if (!finishOverlay) {
      finishOverlay = document.createElement('div');
      finishOverlay.id = 'pink-finish-overlay';
      finishOverlay.className = 'pink-hidden';
      finishOverlay.innerHTML = `
        <div class="pink-finish-card">
          <div id="pink-finish-track-name" class="pink-finish-track-name pink-hidden"></div>
          <div class="pink-finish-title">ФИНИШ</div>
          <div id="pink-finish-medal-hero" class="pink-finish-medal-hero tier-none">
            <div class="pink-medal-emblem-wrap" aria-hidden="true">
              <div class="pink-medal-halo"></div>
              <div id="pink-medal-emblem-svg" class="pink-medal-emblem-svg"></div>
            </div>
            <div class="pink-medal-hero-copy">
              <div id="pink-medal-new-badge" class="pink-medal-new-badge pink-hidden">НОВАЯ МЕДАЛЬ!</div>
              <div id="pink-medal-hero-title" class="pink-medal-hero-title">ФИНИШ</div>
              <div id="pink-medal-hero-sub" class="pink-medal-hero-sub pink-tabular"></div>
            </div>
          </div>
          <div class="pink-finish-badges">
            <div id="pink-finish-medal" class="pink-medal-badge is-gold pink-hidden"><span>ЗОЛОТО</span></div>
            <div id="pink-finish-pb" class="pink-pb-badge pink-hidden">НОВЫЙ РЕКОРД</div>
            <div id="pink-finish-clean" class="pink-clean-badge pink-hidden">ЧИСТЫЙ ЗАЕЗД</div>
          </div>
          <div id="pink-finish-time" class="pink-finish-time pink-tabular">00:00.00</div>
          <div id="pink-finish-next-medal" class="pink-next-medal pink-tabular pink-hidden"></div>
          <div id="pink-medal-ladder" class="pink-medal-ladder pink-tabular" aria-label="Медали трассы"></div>
          <div id="pink-finish-ghost-label" class="pink-finish-ghost-label pink-tabular pink-hidden"></div>
          <div class="pink-stats-row">
            <div class="pink-stat-box">
              <div class="pink-label-mini">МАКС. СКОРОСТЬ</div>
              <div id="pink-finish-top-speed" class="pink-stat-val pink-tabular">0 км/ч</div>
            </div>
            <div class="pink-stat-box">
              <div class="pink-label-mini">ВРЕМЯ В ВОЗДУХЕ</div>
              <div id="pink-finish-airtime" class="pink-stat-val pink-tabular">0.00 с</div>
            </div>
            <div id="pink-finish-flow-box" class="pink-stat-box pink-hidden">
              <div class="pink-label-mini">ФЛОУ</div>
              <div id="pink-finish-flow" class="pink-stat-val pink-tabular">0</div>
            </div>
          </div>
          <div id="pink-finish-splits" class="pink-finish-splits pink-tabular pink-hidden" aria-label="Разбивка по секторам"></div>
          <div id="pink-finish-sectors" class="pink-sectors-row pink-tabular pink-hidden" aria-label="Сектора"></div>
          <div id="pink-finish-telemetry" class="pink-finish-telemetry pink-hidden" aria-label="Телеметрия заезда"></div>
          <div class="pink-finish-actions">
            <button type="button" id="pink-restart-btn" class="pink-cta-btn">ЕЩЁ РАЗ</button>
            <button type="button" id="pink-finish-tv-replay-btn" class="pink-btn pink-btn-secondary pink-secondary-btn" style="border-color: rgba(255, 62, 127, 0.62); box-shadow: 0 0 14px rgba(255, 45, 117, 0.22);"><span aria-hidden="true" style="color: #ff2d75; margin-right: 6px; text-shadow: 0 0 8px rgba(255, 45, 117, 0.85);">●</span>ТВ-РЕПЛЕЙ</button>
            <button type="button" id="pink-finish-menu-btn" class="pink-secondary-btn">В МЕНЮ</button>
          </div>
          <div class="pink-finish-hint">R / Enter — мгновенный рестарт</div>
        </div>
      `;
      body.appendChild(finishOverlay);
    }

    // 4b. Non-obstructive Crash Ejection Overlay (center 100% clear for ragdoll flight)
    let crashOverlay = document.getElementById('pink-crash-overlay');
    if (!crashOverlay) {
      crashOverlay = document.createElement('div');
      crashOverlay.id = 'pink-crash-overlay';
      crashOverlay.className = 'pink-crash-overlay pink-hidden';
      crashOverlay.innerHTML = `
        <div class="pink-crash-vignette" aria-hidden="true"></div>
        <div class="pink-crash-banner" role="status" aria-live="assertive">
          <div class="pink-crash-banner-main">
            <span class="pink-crash-title">ПАДЕНИЕ</span>
            <span id="pink-crash-reason" class="pink-crash-reason">ВЫЛЕТ ЧЕРЕЗ РУЛЬ</span>
          </div>
          <div id="pink-crash-distance" class="pink-crash-distance pink-tabular">ПОЛЁТ: 0.0 м</div>
        </div>
        <div class="pink-crash-footer">
          <div id="pink-crash-countdown" class="pink-crash-countdown pink-tabular">Рестарт с начала трассы через 3 с...</div>
          <button type="button" id="pink-crash-restart-btn" class="pink-cta-btn pink-crash-restart-btn">С НАЧАЛА ТРАССЫ [R]</button>
        </div>
      `;
      body.appendChild(crashOverlay);
    }

    // 5. Motorsport Settings Modal (#pink-settings-modal)
    let settingsModal = document.getElementById('pink-settings-modal');
    if (!settingsModal) {
      settingsModal = document.createElement('div');
      settingsModal.id = 'pink-settings-modal';
      settingsModal.className = 'pink-hidden';
      settingsModal.innerHTML = `
        <div class="pink-settings-card" role="dialog" aria-modal="true" aria-labelledby="pink-settings-title">
          <div class="pink-settings-header">
            <div class="pink-settings-title-wrap">
              ${SETTINGS_ICON_SVG}
              <h2 id="pink-settings-title" class="pink-settings-title">НАСТРОЙКИ</h2>
            </div>
            <button type="button" id="pink-settings-close-x" class="pink-settings-close-x" aria-label="Закрыть">×</button>
          </div>

          <div class="pink-settings-tabs" role="tablist">
            <button type="button" class="pink-settings-tab is-active" role="tab" aria-selected="true" data-tab="graphics">ГРАФИКА</button>
            <button type="button" class="pink-settings-tab" role="tab" aria-selected="false" data-tab="audio">ЗВУК</button>
            <button type="button" class="pink-settings-tab" role="tab" aria-selected="false" data-tab="controls">УПРАВЛЕНИЕ</button>
          </div>

          <div class="pink-settings-body">
            <!-- ГРАФИКА -->
            <div class="pink-settings-panel" data-panel="graphics">
              <div class="pink-setting-row">
                <div class="pink-setting-info">
                  <div class="pink-setting-label">Качество графики</div>
                  <div class="pink-setting-desc">Детализация сцены и текстур</div>
                </div>
                <div class="pink-seg-group" data-setting="quality">
                  <button type="button" class="pink-seg-btn" data-value="low">Низкое</button>
                  <button type="button" class="pink-seg-btn" data-value="medium">Среднее</button>
                  <button type="button" class="pink-seg-btn" data-value="high">Высокое</button>
                  <button type="button" class="pink-seg-btn" data-value="ultra" data-quality="ultra">Ультра</button>
                </div>
              </div>

              <div class="pink-setting-row">
                <div class="pink-setting-info">
                  <div class="pink-setting-label">Тени</div>
                  <div id="pink-set-shadows-desc" class="pink-setting-desc">Динамические тени от солнца</div>
                </div>
                <button type="button" id="pink-set-shadows" class="pink-toggle-btn" role="switch" aria-checked="true">
                  <span class="pink-toggle-knob"></span>
                </button>
              </div>

              <div class="pink-setting-row">
                <div class="pink-setting-info">
                  <div class="pink-setting-label">Пост-эффекты</div>
                  <div id="pink-set-postprocess-desc" class="pink-setting-desc">Свечение, SSAO и тональная коррекция</div>
                </div>
                <button type="button" id="pink-set-postprocess" class="pink-toggle-btn" role="switch" aria-checked="true" aria-label="Пост-эффекты">
                  <span class="pink-toggle-knob"></span>
                </button>
              </div>

              <div class="pink-setting-row">
                <div class="pink-setting-info">
                  <div class="pink-setting-label">Поле зрения (FOV)</div>
                  <div class="pink-setting-desc">Ширина обзора камеры</div>
                </div>
                <div class="pink-slider-wrap">
                  <input type="range" id="pink-set-fov" class="pink-slider" min="65" max="105" step="1" value="78" />
                  <span id="pink-set-fov-val" class="pink-slider-val pink-tabular">78°</span>
                </div>
              </div>

              <div class="pink-setting-row">
                <div class="pink-setting-info">
                  <div class="pink-setting-label">Счётчик FPS</div>
                  <div class="pink-setting-desc">Показывать частоту кадров в HUD</div>
                </div>
                <button type="button" id="pink-set-show-fps" class="pink-toggle-btn" role="switch" aria-checked="false">
                  <span class="pink-toggle-knob"></span>
                </button>
              </div>
            </div>

            <!-- ЗВУК -->
            <div class="pink-settings-panel pink-hidden" data-panel="audio">
              <div class="pink-setting-row">
                <div class="pink-setting-info">
                  <div class="pink-setting-label">Общая громкость</div>
                  <div class="pink-setting-desc">Мастер-уровень всего звука</div>
                </div>
                <div class="pink-slider-wrap">
                  <input type="range" id="pink-set-master-vol" class="pink-slider" min="0" max="100" step="1" value="85" />
                  <span id="pink-set-master-vol-val" class="pink-slider-val pink-tabular">85%</span>
                </div>
              </div>

              <div class="pink-setting-row">
                <div class="pink-setting-info">
                  <div class="pink-setting-label">Природа и ветер</div>
                  <div class="pink-setting-desc">Свист воздуха и атмосфера трассы</div>
                </div>
                <div class="pink-slider-wrap">
                  <input type="range" id="pink-set-nature-vol" class="pink-slider" min="0" max="100" step="1" value="75" />
                  <span id="pink-set-nature-vol-val" class="pink-slider-val pink-tabular">75%</span>
                </div>
              </div>

              <div class="pink-setting-row">
                <div class="pink-setting-info">
                  <div class="pink-setting-label">Звуки байка</div>
                  <div class="pink-setting-desc">Шины, трещотка, тормоза и удары</div>
                </div>
                <div class="pink-slider-wrap">
                  <input type="range" id="pink-set-bike-vol" class="pink-slider" min="0" max="100" step="1" value="90" />
                  <span id="pink-set-bike-vol-val" class="pink-slider-val pink-tabular">90%</span>
                </div>
              </div>
            </div>

            <!-- УПРАВЛЕНИЕ -->
            <div class="pink-settings-panel pink-hidden" data-panel="controls">
              <div class="pink-setting-row">
                <div class="pink-setting-info">
                  <div class="pink-setting-label">Камера</div>
                  <div class="pink-setting-desc">Вид по умолчанию на трассе</div>
                </div>
                <div class="pink-seg-group" data-setting="cameraMode">
                  <button type="button" class="pink-seg-btn" data-value="fpv">От 1-го лица</button>
                  <button type="button" class="pink-seg-btn" data-value="chase">От 3-го лица</button>
                </div>
              </div>

              <div class="pink-setting-row">
                <div class="pink-setting-info">
                  <div class="pink-setting-label">Чувствительность руля</div>
                  <div class="pink-setting-desc">Отклик поворота и наклона</div>
                </div>
                <div class="pink-slider-wrap">
                  <input type="range" id="pink-set-steer-sens" class="pink-slider" min="50" max="150" step="5" value="100" />
                  <span id="pink-set-steer-sens-val" class="pink-slider-val pink-tabular">100%</span>
                </div>
              </div>

              <div class="pink-setting-row">
                <div class="pink-setting-info">
                  <div class="pink-setting-label">Призрак-соперник</div>
                  <div class="pink-setting-desc">Отображать силуэт рекорда / эталона</div>
                </div>
                <button type="button" id="pink-set-ghost" class="pink-toggle-btn" role="switch" aria-checked="true">
                  <span class="pink-toggle-knob"></span>
                </button>
              </div>

              <div class="pink-setting-row">
                <div class="pink-setting-info">
                  <div class="pink-setting-label">Авто-газ (моб.)</div>
                  <div class="pink-setting-desc">Постоянный разгон без удержания ГАЗ</div>
                </div>
                <button type="button" id="pink-set-autogas" class="pink-toggle-btn" role="switch" aria-checked="false">
                  <span class="pink-toggle-knob"></span>
                </button>
              </div>

              <div class="pink-setting-row">
                <div class="pink-setting-info">
                  <div class="pink-setting-label">Сенсорное управление</div>
                  <div class="pink-setting-desc">Показывать кнопки на экране</div>
                </div>
                <div class="pink-seg-group" data-setting="touchMode">
                  <button type="button" class="pink-seg-btn" data-value="auto">Авто</button>
                  <button type="button" class="pink-seg-btn" data-value="show">Вкл</button>
                  <button type="button" class="pink-seg-btn" data-value="hide">Выкл</button>
                </div>
              </div>
            </div>
          </div>

          <div class="pink-settings-footer">
            <button type="button" id="pink-settings-reset-btn" class="pink-secondary-btn pink-settings-reset-btn">СБРОСИТЬ</button>
            <button type="button" id="pink-settings-done-btn" class="pink-cta-btn pink-settings-done-btn">ГОТОВО</button>
          </div>
        </div>
      `;
      body.appendChild(settingsModal);
    }

    // 6. Ergonomic Mobile Touch Controls (+ Left-side Auto-Gas Toggle)
    let touchControls = document.getElementById('pink-touch-controls');
    if (!touchControls) {
      touchControls = document.createElement('div');
      touchControls.id = 'pink-touch-controls';
      touchControls.className = 'pink-hidden';
      touchControls.innerHTML = `
        <div id="pink-portrait-banner" class="pink-portrait-banner">
          <span>Поверните экран горизонтально</span>
          <button type="button" id="pink-portrait-dismiss" class="pink-portrait-dismiss" aria-label="Скрыть">×</button>
        </div>

        <button type="button" id="pink-auto-gas-btn" class="pink-auto-gas-btn" aria-pressed="false" aria-label="Авто-газ">
          <span class="pink-auto-gas-dot" aria-hidden="true"></span>
          <span>Авто-газ</span>
        </button>

        <div class="pink-steer-zone">
          <div id="pink-steer-pad" class="pink-steer-pad" role="slider" aria-label="Руль" aria-valuemin="-1" aria-valuemax="1" aria-valuenow="0">
            <span class="pink-steer-guide pink-steer-guide-left" aria-hidden="true">${CHEVRON_LEFT_SVG}</span>
            <span class="pink-steer-guide pink-steer-guide-right" aria-hidden="true">${CHEVRON_RIGHT_SVG}</span>
            <div id="pink-steer-thumb" class="pink-steer-thumb"></div>
          </div>
        </div>

        <div class="pink-action-zone">
          <button type="button" id="pink-touch-pump" class="pink-touch-btn pink-touch-pump" aria-label="Памп">
            <span class="pink-touch-btn-sub" aria-hidden="true">${PUMP_ICON_SVG}</span>
            <span>ПАМП</span>
          </button>
          <button type="button" id="pink-touch-drift" class="pink-touch-btn pink-touch-drift" aria-label="Дрифт">
            <span class="pink-touch-btn-sub" aria-hidden="true">${DRIFT_ICON_SVG}</span>
            <span>ДРИФТ</span>
          </button>
          <button type="button" id="pink-touch-jump" class="pink-touch-btn pink-touch-jump" aria-label="Прыжок">
            <span class="pink-touch-btn-sub" aria-hidden="true">${JUMP_ICON_SVG}</span>
            <span>ПРЫЖОК</span>
          </button>
          <button type="button" id="pink-touch-brake" class="pink-touch-btn pink-touch-brake" aria-label="Тормоз">
            <span class="pink-touch-btn-sub" aria-hidden="true">${BRAKE_ICON_SVG}</span>
            <span>ТОРМОЗ</span>
          </button>
          <button type="button" id="pink-touch-pedal" class="pink-touch-btn pink-touch-pedal" aria-label="Газ">
            <span class="pink-touch-btn-sub" aria-hidden="true">${GAS_ICON_SVG}</span>
            <span>ГАЗ</span>
          </button>
        </div>
      `;
      body.appendChild(touchControls);
    }

    // 7. Floating Photo Mode HUD Bar (#pink-photo-bar) + Restore Pill
    let photoBar = document.getElementById('pink-photo-bar');
    if (!photoBar) {
      photoBar = document.createElement('div');
      photoBar.id = 'pink-photo-bar';
      photoBar.className = 'pink-photo-bar pink-hidden';
      photoBar.setAttribute('role', 'region');
      photoBar.setAttribute('aria-label', 'Фото-режим');
      photoBar.innerHTML = `
        <div class="pink-photo-presets" role="group" aria-label="Пресеты камеры">
          <button type="button" class="pink-photo-preset is-active" data-photo-preset="hero">Герой</button>
          <button type="button" class="pink-photo-preset" data-photo-preset="whip">Сбоку</button>
          <button type="button" class="pink-photo-preset" data-photo-preset="wheel">Колесо</button>
          <button type="button" class="pink-photo-preset" data-photo-preset="top">Сверху</button>
          <button type="button" class="pink-photo-preset" data-photo-preset="front">Фронт</button>
        </div>
        <div class="pink-photo-sliders">
          <label class="pink-photo-slider" for="pink-photo-fov">
            <span class="pink-photo-slider-head">
              <span>FOV</span>
              <span id="pink-photo-fov-val" class="pink-tabular">50°</span>
            </span>
            <input id="pink-photo-fov" type="range" min="28" max="85" step="1" value="50" />
          </label>
          <label class="pink-photo-slider" for="pink-photo-roll">
            <span class="pink-photo-slider-head">
              <span>Крен</span>
              <span id="pink-photo-roll-val" class="pink-tabular">0°</span>
            </span>
            <input id="pink-photo-roll" type="range" min="-25" max="25" step="1" value="0" />
          </label>
          <label class="pink-photo-slider" for="pink-photo-zoom">
            <span class="pink-photo-slider-head">
              <span>Зум</span>
              <span id="pink-photo-zoom-val" class="pink-tabular">4.5 м</span>
            </span>
            <input id="pink-photo-zoom" type="range" min="1.6" max="12" step="0.1" value="4.5" />
          </label>
        </div>
        <div class="pink-photo-actions">
          <button type="button" id="pink-photo-hide-btn" class="pink-photo-action" data-photo-action="hide-ui">Скрыть UI</button>
          <button type="button" id="pink-photo-capture-btn" class="pink-photo-action is-capture" data-photo-action="capture">Снять PNG</button>
          <button type="button" id="pink-photo-exit-btn" class="pink-photo-action is-exit" data-photo-action="exit">Выйти</button>
        </div>
      `;
      body.appendChild(photoBar);
    }

    let photoRestorePill = document.getElementById('pink-photo-restore-pill');
    if (!photoRestorePill) {
      photoRestorePill = document.createElement('button');
      photoRestorePill.id = 'pink-photo-restore-pill';
      photoRestorePill.type = 'button';
      photoRestorePill.className = 'pink-photo-restore-pill pink-hidden';
      photoRestorePill.setAttribute('aria-label', 'Показать панель фото-режима');
      photoRestorePill.textContent = 'Показать UI';
      body.appendChild(photoRestorePill);
    }

    // 6. Controls Modal (#pink-controls-modal)
    let controlsModal = document.getElementById('pink-controls-modal');
    if (!controlsModal) {
      controlsModal = document.createElement('div');
      controlsModal.id = 'pink-controls-modal';
      controlsModal.className = 'pink-hidden';
      controlsModal.innerHTML = `
        <div class="pink-controls-modal-card" role="dialog" aria-modal="true" aria-labelledby="pink-controls-title">
          <div class="pink-controls-modal-header">
            <div class="pink-controls-modal-title-wrap">
              ${CONTROLS_ICON_SVG}
              <h2 id="pink-controls-title" class="pink-controls-modal-title">УПРАВЛЕНИЕ</h2>
            </div>
            <button type="button" id="pink-controls-close-btn" class="pink-settings-close-x" aria-label="Закрыть">×</button>
          </div>
          <div class="pink-controls-modal-grid">
            <div class="pink-controls-group">
              <div class="pink-controls-group-label">Управление и тормоза</div>
              <div class="pink-controls-row"><span class="pink-kbd">A / D</span><span class="pink-controls-action">Руль / Вип</span></div>
              <div class="pink-controls-row"><span class="pink-kbd">W</span><span class="pink-controls-action">Газ (Тангаж в воздухе)</span></div>
              <div class="pink-controls-row"><span class="pink-kbd">S / ↓</span><span class="pink-controls-action">Задний тормоз (занос)</span></div>
              <div class="pink-controls-row"><span class="pink-kbd">F / E</span><span class="pink-controls-action">Передний тормоз (мощный)</span></div>
            </div>
            <div class="pink-controls-group">
              <div class="pink-controls-group-label">Техника и камера</div>
              <div class="pink-controls-row"><span class="pink-kbd">C / Ctrl</span><span class="pink-controls-action">Памп</span></div>
              <div class="pink-controls-row"><span class="pink-kbd">Space</span><span class="pink-controls-action">Прыжок / Мягкая посадка</span></div>
              <div class="pink-controls-row"><span class="pink-kbd">Shift</span><span class="pink-controls-action">Дрифт</span></div>
              <div class="pink-controls-row"><span class="pink-kbd">Q</span><span class="pink-controls-action">Мануал</span></div>
              <div class="pink-controls-row"><span class="pink-kbd">V</span><span class="pink-controls-action">Смена камеры (FPV / 3-е лицо)</span></div>
              <div class="pink-controls-row"><span class="pink-kbd">Esc</span><span class="pink-controls-action">Пауза / Фоторежим</span></div>
            </div>
          </div>
        </div>
      `;
      body.appendChild(controlsModal);
    }

    this.els = {
      startOverlay,
      heroSubtitle: document.getElementById('pink-hero-subtitle'),
      startGoal: document.getElementById('pink-start-goal'),
      trackSelector: document.getElementById('pink-track-selector'),
      trackGrid: document.getElementById('pink-track-grid'),
      startBtn: document.getElementById('pink-start-btn'),
      startControlsBtn: document.getElementById('pink-start-controls-btn'),
      startSettingsBtn: document.getElementById('pink-start-settings-btn'),
      touchPrefBtn: document.getElementById('pink-touch-pref-btn'),
      touchPrefText: document.getElementById('pink-touch-pref-text'),
      controlsModal,
      controlsCloseBtn: document.getElementById('pink-controls-close-btn'),
      hud,
      speedVignette: document.getElementById('pink-speed-vignette'),
      hudTime: document.getElementById('pink-hud-time'),
      hudSpeedInlineVal: document.getElementById('pink-hud-speed-inline-val'),
      staminaInlineWrap: document.getElementById('pink-hud-stamina-inline-wrap'),
      staminaInlineFill: document.getElementById('pink-hud-stamina-inline-fill'),
      pacePill: document.getElementById('pink-pace-pill'),
      splitDelta: document.getElementById('pink-split-delta'),
      splitBanner: document.getElementById('pink-split-banner'),
      fpsBadge: document.getElementById('pink-fps-badge'),
      progressTrack: document.getElementById('pink-progress-track'),
      hudProgressFill: document.getElementById('pink-hud-progress-fill'),
      splitPips: Array.from(hud.querySelectorAll('.pink-progress-pip')),
      hudBikeMarkerRail: document.getElementById('pink-hud-bike-marker-rail'),
      hudBikeMarker: document.getElementById('pink-hud-bike-marker'),
      preloadWrap: document.getElementById('pink-preload-wrap'),
      preloadLabel: document.getElementById('pink-preload-label'),
      preloadBar: document.getElementById('pink-preload-bar'),
      preloadFill: document.getElementById('pink-preload-fill'),
      calloutPill: document.getElementById('pink-callout-pill'),
      surfaceBadge: document.getElementById('pink-surface-badge'),
      wobbleAlert: document.getElementById('pink-wobble-alert'),
      wobbleText: document.getElementById('pink-wobble-text'),
      wobbleFill: document.getElementById('pink-wobble-fill'),
      btnCamera: document.getElementById('pink-btn-camera'),
      cameraLabel: document.getElementById('pink-camera-label'),
      cameraShort: document.getElementById('pink-camera-short'),
      btnReset: document.getElementById('pink-btn-reset'),
      btnAudio: document.getElementById('pink-btn-audio'),
      audioLabel: document.getElementById('pink-audio-label'),
      btnTouch: document.getElementById('pink-btn-touch'),
      btnPause: document.getElementById('pink-btn-pause'),
      hudSpeed: document.getElementById('pink-hud-speed'),
      suspWidget: document.getElementById('pink-susp-widget'),
      suspFillF: document.getElementById('pink-susp-fill-f'),
      suspFillR: document.getElementById('pink-susp-fill-r'),
      brakeWidget: document.getElementById('pink-brake-widget'),
      brakeColF: document.getElementById('pink-brake-col-f'),
      brakeColR: document.getElementById('pink-brake-col-r'),
      brakeFillF: document.getElementById('pink-brake-fill-f'),
      brakeFillR: document.getElementById('pink-brake-fill-r'),
      brakeLblF: document.getElementById('pink-brake-lbl-f'),
      brakeLblR: document.getElementById('pink-brake-lbl-r'),
      brakeWidgetInline: document.getElementById('pink-brake-widget-inline'),
      brakeColFInline: document.getElementById('pink-brake-col-f-inline'),
      brakeColRInline: document.getElementById('pink-brake-col-r-inline'),
      brakeFillFInline: document.getElementById('pink-brake-fill-f-inline'),
      brakeFillRInline: document.getElementById('pink-brake-fill-r-inline'),
      brakeLblFInline: document.getElementById('pink-brake-lbl-f-inline'),
      brakeLblRInline: document.getElementById('pink-brake-lbl-r-inline'),
      airGauge: document.getElementById('pink-air-gauge'),
      airTargetBar: document.getElementById('pink-air-target-bar'),
      airBikeBar: document.getElementById('pink-air-bike-bar'),
      airScrub: document.getElementById('pink-air-scrub'),
      flowChip: document.getElementById('pink-flow-chip'),
      flowVal: document.getElementById('pink-flow-val'),
      flowScore: document.getElementById('pink-flow-score'),
      flowDecayFill: document.getElementById('pink-flow-decay-fill'),
      flowChipInline: document.getElementById('pink-flow-chip-inline'),
      flowValInline: document.getElementById('pink-flow-val-inline'),
      flowScoreInline: document.getElementById('pink-flow-score-inline'),
      flowDecayFillInline: document.getElementById('pink-flow-decay-fill-inline'),
      staminaWrap: document.getElementById('pink-hud-stamina-wrap'),
      staminaFill: document.getElementById('pink-hud-stamina-fill'),
      pauseOverlay,
      pauseTrackName: document.getElementById('pink-pause-track-name'),
      pauseResumeBtn: document.getElementById('pink-pause-resume-btn'),
      pausePhotoBtn: document.getElementById('pink-pause-photo-btn'),
      pauseSettingsBtn: document.getElementById('pink-pause-settings-btn'),
      pauseRestartBtn: document.getElementById('pink-pause-restart-btn'),
      pauseMenuBtn: document.getElementById('pink-pause-menu-btn'),
      pauseTouchBtn: document.getElementById('pink-pause-touch-btn'),
      pauseTouchText: document.getElementById('pink-pause-touch-text'),
      finishOverlay,
      finishTrackName: document.getElementById('pink-finish-track-name'),
      finishMedalHero: document.getElementById('pink-finish-medal-hero'),
      medalEmblemSvg: document.getElementById('pink-medal-emblem-svg'),
      medalNewBadge: document.getElementById('pink-medal-new-badge'),
      medalHeroTitle: document.getElementById('pink-medal-hero-title'),
      medalHeroSub: document.getElementById('pink-medal-hero-sub'),
      medalLadder: document.getElementById('pink-medal-ladder'),
      finishMedal: document.getElementById('pink-finish-medal'),
      finishPb: document.getElementById('pink-finish-pb'),
      finishClean: document.getElementById('pink-finish-clean'),
      finishTime: document.getElementById('pink-finish-time'),
      finishNextMedal: document.getElementById('pink-finish-next-medal'),
      finishGhostLabel: document.getElementById('pink-finish-ghost-label'),
      finishTopSpeed: document.getElementById('pink-finish-top-speed'),
      finishAirtime: document.getElementById('pink-finish-airtime'),
      finishFlowBox: document.getElementById('pink-finish-flow-box'),
      finishFlow: document.getElementById('pink-finish-flow'),
      finishSplits: document.getElementById('pink-finish-splits'),
      finishSectors: document.getElementById('pink-finish-sectors'),
      finishTelemetry: document.getElementById('pink-finish-telemetry'),
      restartBtn: document.getElementById('pink-restart-btn'),
      finishTvReplayBtn: document.getElementById('pink-finish-tv-replay-btn'),
      finishMenuBtn: document.getElementById('pink-finish-menu-btn'),
      crashOverlay,
      crashReason: document.getElementById('pink-crash-reason'),
      crashDistance: document.getElementById('pink-crash-distance'),
      crashCountdown: document.getElementById('pink-crash-countdown'),
      crashRestartBtn: document.getElementById('pink-crash-restart-btn'),
      settingsModal,
      settingsCloseX: document.getElementById('pink-settings-close-x'),
      settingsResetBtn: document.getElementById('pink-settings-reset-btn'),
      settingsDoneBtn: document.getElementById('pink-settings-done-btn'),
      setShadows: document.getElementById('pink-set-shadows'),
      setShadowsDesc: document.getElementById('pink-set-shadows-desc'),
      setPostProcess: document.getElementById('pink-set-postprocess'),
      setPostProcessDesc: document.getElementById('pink-set-postprocess-desc'),
      setFov: document.getElementById('pink-set-fov'),
      setFovVal: document.getElementById('pink-set-fov-val'),
      setShowFps: document.getElementById('pink-set-show-fps'),
      setMasterVol: document.getElementById('pink-set-master-vol'),
      setMasterVolVal: document.getElementById('pink-set-master-vol-val'),
      setNatureVol: document.getElementById('pink-set-nature-vol'),
      setNatureVolVal: document.getElementById('pink-set-nature-vol-val'),
      setBikeVol: document.getElementById('pink-set-bike-vol'),
      setBikeVolVal: document.getElementById('pink-set-bike-vol-val'),
      setSteerSens: document.getElementById('pink-set-steer-sens'),
      setSteerSensVal: document.getElementById('pink-set-steer-sens-val'),
      setGhost: document.getElementById('pink-set-ghost'),
      setAutoGas: document.getElementById('pink-set-autogas'),
      touchControls,
      portraitBanner: document.getElementById('pink-portrait-banner'),
      portraitDismiss: document.getElementById('pink-portrait-dismiss'),
      autoGasBtn: document.getElementById('pink-auto-gas-btn'),
      steerPad: document.getElementById('pink-steer-pad'),
      steerThumb: document.getElementById('pink-steer-thumb'),
      touchPedal: document.getElementById('pink-touch-pedal'),
      touchBrake: document.getElementById('pink-touch-brake'),
      touchJump: document.getElementById('pink-touch-jump'),
      touchPump: document.getElementById('pink-touch-pump'),
      touchDrift: document.getElementById('pink-touch-drift'),
      manualBar: document.getElementById('pink-manual-bar'),
      manualFill: document.getElementById('pink-manual-fill'),
      photoBar,
      photoRestorePill,
      photoPresetBtns: Array.from(photoBar.querySelectorAll('[data-photo-preset]')),
      photoFov: document.getElementById('pink-photo-fov'),
      photoFovVal: document.getElementById('pink-photo-fov-val'),
      photoRoll: document.getElementById('pink-photo-roll'),
      photoRollVal: document.getElementById('pink-photo-roll-val'),
      photoZoom: document.getElementById('pink-photo-zoom'),
      photoZoomVal: document.getElementById('pink-photo-zoom-val'),
      photoHideBtn: document.getElementById('pink-photo-hide-btn'),
      photoCaptureBtn: document.getElementById('pink-photo-capture-btn'),
      photoExitBtn: document.getElementById('pink-photo-exit-btn'),
    };
  }

  setUiSoundHandler(fn) {
    this._onUiSound = typeof fn === 'function' ? fn : null;
  }

  _emitUiSound(kind) {
    if (this._disposed || !kind || !this._onUiSound) return;
    try {
      this._onUiSound(kind);
    } catch {}
  }

  _cycleTouchMode() {
    let next = 'auto';
    if (this._touchMode === 'auto') next = 'show';
    else if (this._touchMode === 'show') next = 'hide';
    this._updateSetting('touchMode', next);
  }

  _bindEvents() {
    const e = this.els;

    // Track Selector card clicks
    this._addListener(e.trackGrid, 'click', (ev) => {
      const card = ev.target && typeof ev.target.closest === 'function'
        ? ev.target.closest('.pink-track-card')
        : null;
      if (!card) return;
      const trackId = card.dataset.trackId;
      if (!trackId) return;
      this._emitUiSound('click');
      const match = this._tracks.find((t) => t.id === trackId);
      if (match) {
        this.setActiveTrack(match, null);
      } else {
        this._activeTrackId = trackId;
        this._syncTrackSelectorSelection();
      }
      if (this._onSelectTrack) {
        this._onSelectTrack(trackId);
      } else if (typeof this.callbacks.onSelectTrack === 'function') {
        this.callbacks.onSelectTrack(trackId);
      }
    });

    // Start & Restart & Menu
    this._addListener(e.startBtn, 'click', () => {
      this._emitUiSound('confirm');
      this.closeControls();
      this.closeSettings();
      this.hidePauseScreen();
      if (typeof this.callbacks.onStart === 'function') this.callbacks.onStart();
    });
    this._addListener(e.startControlsBtn, 'click', (ev) => {
      this._emitUiSound('click');
      this.openControls(ev?.currentTarget || e.startControlsBtn);
    });
    this._addListener(e.controlsCloseBtn, 'click', () => {
      this._emitUiSound('back');
      this.closeControls();
    });
    this._addListener(e.controlsModal, 'click', (ev) => {
      if (ev.target === e.controlsModal) {
        this._emitUiSound('back');
        this.closeControls();
      }
    });
    this._addListener(e.startSettingsBtn, 'click', (ev) => {
      this._emitUiSound('click');
      this.closeControls();
      this.openSettings(ev?.currentTarget || e.startSettingsBtn);
    });
    this._addListener(e.pauseSettingsBtn, 'click', (ev) => {
      this._emitUiSound('click');
      this.openSettings(ev?.currentTarget || e.pauseSettingsBtn);
    });

    this._addListener(e.restartBtn, 'click', () => {
      this._emitUiSound('confirm');
      this.closeSettings();
      this.hidePauseScreen();
      if (typeof this.callbacks.onRestart === 'function') this.callbacks.onRestart();
    });
    this._addListener(e.finishTvReplayBtn, 'click', () => {
      this._emitUiSound('confirm');
      this.closeSettings();
      this.hidePauseScreen();
      this.callbacks?.onTVReplay?.();
    });
    this._addListener(e.finishMenuBtn, 'click', () => {
      this._emitUiSound('back');
      this.closeSettings();
      this.hideFinishScreen();
      this.showStartScreen();
      if (typeof this.callbacks.onMenu === 'function') this.callbacks.onMenu();
    });
    this._addListener(e.crashRestartBtn, 'click', () => {
      this._emitUiSound('confirm');
      this.closeSettings();
      this.hidePauseScreen();
      this.hideCrashOverlay();
      if (typeof this.callbacks.onCrashRestart === 'function') {
        this.callbacks.onCrashRestart();
      } else if (typeof this.callbacks.onRestart === 'function') {
        this.callbacks.onRestart();
      }
    });

    // Touch visibility toggles (Start Screen on touch + Pause Menu everywhere)
    this._addListener(e.touchPrefBtn, 'click', () => {
      this._emitUiSound('toggle');
      this._cycleTouchMode();
    });
    this._addListener(e.pauseTouchBtn, 'click', () => {
      this._emitUiSound('toggle');
      this._cycleTouchMode();
    });

    // Pause menu buttons
    this._addListener(e.pauseResumeBtn, 'click', () => {
      this._emitUiSound('confirm');
      this._resumeFromPause();
    });
    this._addListener(e.pausePhotoBtn, 'click', () => {
      this._emitUiSound('confirm');
      this.callbacks.onEnterPhotoMode?.();
    });

    // Photo Mode toolbar controls
    if (Array.isArray(e.photoPresetBtns)) {
      for (const btn of e.photoPresetBtns) {
        this._addListener(btn, 'click', () => {
          const preset = btn.dataset?.photoPreset || btn.getAttribute('data-photo-preset');
          if (!preset) return;
          this._emitUiSound('toggle');
          this._setPhotoPresetUI(preset);
          this._photoParams.preset = preset;
          this.callbacks.onPhotoParamChange?.({ preset });
        });
      }
    }
    this._addListener(e.photoFov, 'input', () => {
      const fov = clamp(Math.round(Number(e.photoFov.value) || 50), 28, 85);
      this._photoParams.fov = fov;
      if (e.photoFovVal) e.photoFovVal.textContent = `${fov}°`;
      this.callbacks.onPhotoParamChange?.({ fov });
    });
    this._addListener(e.photoRoll, 'input', () => {
      const rollDeg = clamp(Math.round(Number(e.photoRoll.value) || 0), -25, 25);
      this._photoParams.rollDeg = rollDeg;
      if (e.photoRollVal) e.photoRollVal.textContent = `${rollDeg}°`;
      this.callbacks.onPhotoParamChange?.({ rollDeg, roll: rollDeg });
    });
    this._addListener(e.photoZoom, 'input', () => {
      const distance = clamp(Math.round((Number(e.photoZoom.value) || 4.5) * 10) / 10, 1.6, 12);
      this._photoParams.distance = distance;
      if (e.photoZoomVal) e.photoZoomVal.textContent = `${distance.toFixed(1)} м`;
      this.callbacks.onPhotoParamChange?.({ distance, zoom: distance });
    });
    this._addListener(e.photoHideBtn, 'click', () => {
      this._emitUiSound('toggle');
      this._setPhotoUiHidden(true);
    });
    this._addListener(e.photoRestorePill, 'click', () => {
      this._emitUiSound('toggle');
      this._setPhotoUiHidden(false);
    });
    this._addListener(e.photoCaptureBtn, 'click', () => {
      this._emitUiSound('confirm');
      this.callbacks.onPhotoCapture?.();
    });
    this._addListener(e.photoExitBtn, 'click', () => {
      this._emitUiSound('back');
      this.callbacks.onExitPhotoMode?.();
    });
    this._addListener(e.pauseRestartBtn, 'click', () => {
      this._emitUiSound('confirm');
      this.closeSettings();
      this.hidePauseScreen();
      if (typeof this.callbacks.onRestart === 'function') {
        this.callbacks.onRestart();
      } else if (typeof this.callbacks.onResetBike === 'function') {
        this.callbacks.onResetBike();
      }
    });
    this._addListener(e.pauseMenuBtn, 'click', () => {
      this._emitUiSound('back');
      this.closeSettings();
      this.hidePauseScreen();
      this.showStartScreen();
      if (typeof this.callbacks.onMenu === 'function') this.callbacks.onMenu();
    });

    // Top-right HUD quick icon buttons
    this._addListener(e.btnCamera, 'click', () => {
      this._emitUiSound('toggle');
      if (typeof this.callbacks.onToggleCamera === 'function') this.callbacks.onToggleCamera();
    });
    this._addListener(e.btnReset, 'click', () => {
      if (this._crashVisible) {
        this._emitUiSound('confirm');
        this.closeSettings();
        this.hidePauseScreen();
        this.hideCrashOverlay();
        if (typeof this.callbacks.onCrashRestart === 'function') {
          this.callbacks.onCrashRestart();
        } else if (typeof this.callbacks.onRestart === 'function') {
          this.callbacks.onRestart();
        }
        return;
      }
      this._emitUiSound('click');
      if (typeof this.callbacks.onResetBike === 'function') this.callbacks.onResetBike();
    });
    this._addListener(e.btnAudio, 'click', () => {
      this._emitUiSound('toggle');
      if (typeof this.callbacks.onToggleAudio === 'function') this.callbacks.onToggleAudio();
    });
    this._addListener(e.btnTouch, 'click', () => {
      this._emitUiSound('toggle');
      const next = this._touchVisible ? 'hide' : 'show';
      this._updateSetting('touchMode', next);
    });
    this._addListener(e.btnPause, 'click', () => {
      this._emitUiSound(this._isPaused ? 'confirm' : 'back');
      this.togglePause();
    });

    // Auto-Gas touch toggle
    this._addListener(e.autoGasBtn, 'click', () => {
      this._emitUiSound('toggle');
      this._updateSetting('autoGas', !this._autoGas);
    });

    // Settings modal controls
    this._bindSettingsEvents();

    // Dismissible portrait banner
    this._addListener(e.portraitDismiss, 'click', () => {
      this._emitUiSound('back');
      if (e.portraitBanner) e.portraitBanner.classList.add('is-dismissed');
    });

    // Keyboard input
    this._addListener(window, 'keydown', (ev) => this._onKeyDown(ev));
    this._addListener(window, 'keyup', (ev) => this._onKeyUp(ev));
    this._addListener(window, 'blur', () => this._clearAllInputs());

    // Relative-anchor Slide-to-Steer Touch Pad (pointerId-tracked)
    this._bindSteerPad();

    // Action buttons (multi-touch pointerId isolation)
    this._bindHoldButton(e.touchPedal, this._touchPedalIds);
    this._bindHoldButton(e.touchBrake, this._touchBrakeIds);
    this._bindHoldButton(e.touchJump, this._touchJumpIds);
    this._bindHoldButton(e.touchPump, this._touchPumpIds);
    this._bindHoldButton(e.touchDrift, this._touchDriftIds);
  }

  _syncAutoGasUI() {
    const e = this.els;
    if (e.autoGasBtn) {
      e.autoGasBtn.classList.toggle('is-active', this._autoGas);
      e.autoGasBtn.setAttribute('aria-pressed', this._autoGas ? 'true' : 'false');
    }
    if (e.touchPedal) {
      e.touchPedal.classList.toggle('is-auto-on', this._autoGas);
    }
  }

  _bindSteerPad() {
    const pad = this.els.steerPad;
    if (!pad) return;

    const updateFromClientX = (clientX) => {
      if (this._steerAnchorX === null) return;
      const rect = this._steerPadRect || pad.getBoundingClientRect();
      const halfTravel = Math.max(36, rect && rect.width > 0 ? rect.width * 0.42 : 70);
      const raw = clamp((clientX - this._steerAnchorX) / halfTravel, -1, 1);
      const absRaw = Math.abs(raw);
      let out = 0;
      if (absRaw > STEER_DEADZONE) {
        out = Math.sign(raw) * ((absRaw - STEER_DEADZONE) / (1 - STEER_DEADZONE));
      }
      this._steerValue = clamp(out, -1, 1);
      this._renderSteerThumb(this._steerValue);
    };

    const release = (pointerId) => {
      if (pointerId !== this._steerPointerId) return;
      this._steerPointerId = null;
      this._steerAnchorX = null;
      this._steerPadRect = null;
      this._steerValue = 0;
      pad.classList.remove('is-active', 'is-left', 'is-right');
      this._renderSteerThumb(0);
    };

    this._addListener(pad, 'pointerdown', (ev) => {
      if (this._steerPointerId !== null) return;
      ev.preventDefault();
      this._steerPointerId = ev.pointerId;
      // Relative touch-down anchor: wherever the thumb lands = 0 (zero jerk)
      this._steerAnchorX = ev.clientX;
      this._steerPadRect = pad.getBoundingClientRect();
      this._steerValue = 0;
      pad.classList.add('is-active');
      if (typeof pad.setPointerCapture === 'function') {
        try { pad.setPointerCapture(ev.pointerId); } catch {}
      }
      this._renderSteerThumb(0);
    });

    this._addListener(pad, 'pointermove', (ev) => {
      if (ev.pointerId !== this._steerPointerId) return;
      ev.preventDefault();
      updateFromClientX(ev.clientX);
    });

    this._addListener(pad, 'pointerup', (ev) => release(ev.pointerId));
    this._addListener(pad, 'pointercancel', (ev) => release(ev.pointerId));
    this._addListener(pad, 'lostpointercapture', (ev) => release(ev.pointerId));
  }

  _renderSteerThumb(value) {
    const thumb = this.els.steerThumb;
    const pad = this.els.steerPad;
    if (thumb) {
      const dxStr = (value * STEER_MAX_OFFSET).toFixed(1);
      if (this._lastSteerDx !== dxStr) {
        this._lastSteerDx = dxStr;
        thumb.style.transform = `translate3d(calc(-50% + ${dxStr}px), -50%, 0)`;
      }
    }
    if (pad) {
      const isLeft = value < -0.05;
      if (this._lastSteerLeft !== isLeft) {
        this._lastSteerLeft = isLeft;
        pad.classList.toggle('is-left', isLeft);
      }
      const isRight = value > 0.05;
      if (this._lastSteerRight !== isRight) {
        this._lastSteerRight = isRight;
        pad.classList.toggle('is-right', isRight);
      }
      const ariaVal = value.toFixed(2);
      if (this._lastSteerAriaVal !== ariaVal) {
        this._lastSteerAriaVal = ariaVal;
        pad.setAttribute('aria-valuenow', ariaVal);
      }
    }
  }

  _bindHoldButton(btn, idSet) {
    if (!btn) return;

    const syncClass = () => {
      btn.classList.toggle('is-pressed', idSet.size > 0);
    };

    const release = (ev) => {
      if (!idSet.has(ev.pointerId)) return;
      idSet.delete(ev.pointerId);
      syncClass();
    };

    this._addListener(btn, 'pointerdown', (ev) => {
      ev.preventDefault();
      idSet.add(ev.pointerId);
      if (typeof btn.setPointerCapture === 'function') {
        try { btn.setPointerCapture(ev.pointerId); } catch {}
      }
      syncClass();
    });

    this._addListener(btn, 'pointerup', release);
    this._addListener(btn, 'pointercancel', release);
    this._addListener(btn, 'lostpointercapture', release);
  }

  _isRidingVisible() {
    const e = this.els;
    const startHidden = !e.startOverlay || e.startOverlay.classList.contains('pink-hidden');
    const hudVisible = Boolean(e.hud && !e.hud.classList.contains('pink-hidden'));
    const finishHidden = !e.finishOverlay || e.finishOverlay.classList.contains('pink-hidden');
    const crashHidden = !e.crashOverlay || e.crashOverlay.classList.contains('pink-hidden');
    return startHidden && hudVisible && finishHidden && crashHidden;
  }

  _resumeFromPause() {
    if (!this._isPaused) return;
    this.hidePauseScreen();
    if (typeof this.callbacks.onResume === 'function') this.callbacks.onResume();
  }

  _onKeyDown(ev) {
    if (!ev) return;
    const code = ev.code || '';

    if (code === 'Tab' && (this._controlsOpen || this._settingsOpen || this._isPaused)) {
      const modal = this._controlsOpen
        ? this.els.controlsModal
        : (this._settingsOpen ? this.els.settingsModal : this.els.pauseOverlay);
      if (modal && !modal.classList.contains('pink-hidden')) {
        this._trapModalFocus(ev, modal);
        return;
      }
    }

    if (isEditableTarget(ev.target)) return;

    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      ev.preventDefault();
    }

    if (!ev.repeat) {
      const finishVisible =
        this.els.finishOverlay && !this.els.finishOverlay.classList.contains('pink-hidden');
      const crashVisible =
        this.els.crashOverlay && !this.els.crashOverlay.classList.contains('pink-hidden');

      if (code === 'Escape') {
        if (this._photoModeActive) {
          ev.preventDefault();
          this._emitUiSound('back');
          this.callbacks.onExitPhotoMode?.();
          return;
        }
        if (this._controlsOpen) {
          ev.preventDefault();
          this._emitUiSound('back');
          this.closeControls();
          return;
        }
        if (this._settingsOpen) {
          ev.preventDefault();
          this._emitUiSound('back');
          this.closeSettings();
          return;
        }
        if (this._isPaused) {
          ev.preventDefault();
          this._emitUiSound('confirm');
          this._resumeFromPause();
          return;
        }
        if (this._isRidingVisible()) {
          ev.preventDefault();
          this._emitUiSound('back');
          this.togglePause();
          return;
        }
      }

      if (this._isPaused) {
        // Require Shift+R (or button click) for full restart while paused; ignore bare KeyR
        if (code === 'KeyR' && ev.shiftKey) {
          ev.preventDefault();
          this._emitUiSound('confirm');
          this.hidePauseScreen();
          if (typeof this.callbacks.onRestart === 'function') {
            this.callbacks.onRestart();
          } else if (typeof this.callbacks.onResetBike === 'function') {
            this.callbacks.onResetBike();
          }
          return;
        }
        if (code === 'KeyM') {
          this._emitUiSound('toggle');
          if (typeof this.callbacks.onToggleAudio === 'function') this.callbacks.onToggleAudio();
          return;
        }
        return;
      }

      if (crashVisible && code === 'KeyR') {
        ev.preventDefault();
        this._emitUiSound('confirm');
        this.closeSettings();
        this.hidePauseScreen();
        this.hideCrashOverlay();
        if (typeof this.callbacks.onCrashRestart === 'function') {
          this.callbacks.onCrashRestart();
        } else if (typeof this.callbacks.onRestart === 'function') {
          this.callbacks.onRestart();
        }
        return;
      }

      if (finishVisible && (code === 'KeyR' || code === 'Enter')) {
        ev.preventDefault();
        this._emitUiSound('confirm');
        if (typeof this.callbacks.onRestart === 'function') {
          this.callbacks.onRestart();
        } else if (code === 'KeyR' && typeof this.callbacks.onResetBike === 'function') {
          this.callbacks.onResetBike();
        }
        return;
      }

      if (code === 'KeyV') {
        if (!finishVisible && typeof this.callbacks.onToggleCamera === 'function') {
          this._emitUiSound('toggle');
          this.callbacks.onToggleCamera();
        }
        return;
      }
      if (code === 'KeyR') {
        if (typeof this.callbacks.onResetBike === 'function') {
          this._emitUiSound('click');
          this.callbacks.onResetBike();
        }
        return;
      }
      if (code === 'KeyM') {
        if (typeof this.callbacks.onToggleAudio === 'function') {
          this._emitUiSound('toggle');
          this.callbacks.onToggleAudio();
        }
        return;
      }
    }

    this._keys.add(code);
  }

  _onKeyUp(ev) {
    if (!ev) return;
    this._keys.delete(ev.code || '');
  }

  _clearAllInputs() {
    this._keys.clear();
    this._keySteerSmoothed = 0;
    this._steerPointerId = null;
    this._steerAnchorX = null;
    this._steerPadRect = null;
    this._steerValue = 0;
    this._touchPedalIds.clear();
    this._touchBrakeIds.clear();
    this._touchJumpIds.clear();
    this._touchPumpIds.clear();
    this._touchDriftIds.clear();

    const e = this.els;
    if (e.steerPad) e.steerPad.classList.remove('is-active', 'is-left', 'is-right');
    this._renderSteerThumb(0);
    if (e.touchPedal) e.touchPedal.classList.remove('is-pressed');
    if (e.touchBrake) e.touchBrake.classList.remove('is-pressed');
    if (e.touchJump) e.touchJump.classList.remove('is-pressed');
    if (e.touchPump) e.touchPump.classList.remove('is-pressed');
    if (e.touchDrift) e.touchDrift.classList.remove('is-pressed');
  }

  _updateTouchPrefLabel() {
    let text = 'Сенсор: Авто';
    if (this._touchMode === 'show') {
      text = 'Сенсор: Показать';
    } else if (this._touchMode === 'hide') {
      text = 'Сенсор: Скрыт';
    }
    if (this.els.touchPrefText) this.els.touchPrefText.textContent = text;
    if (this.els.pauseTouchText) this.els.pauseTouchText.textContent = text;
  }

  // --------------------------------------------------------------------------
  // Public API
  // --------------------------------------------------------------------------

  getInput() {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dt = clamp((now - this._lastInputTime) / 1000, 0, 0.1);
    this._lastInputTime = now;

    const out = this._inputScratch;
    if (this._isPaused) {
      out.steer = 0;
      out.pedal = false;
      out.brake = 0;
      out.brakeFront = 0;
      out.brakeRear = 0;
      out.drift = false;
      out.pump = false;
      out.hop = false;
      out.pumpHold = false;
      out.manual = false;
      out.autoGas = this._autoGas;
      return out;
    }

    const k = this._keys;
    const keyLeft = k.has('KeyA') || k.has('ArrowLeft');
    const keyRight = k.has('KeyD') || k.has('ArrowRight');
    const keySteerTarget = (keyRight ? 1 : 0) - (keyLeft ? 1 : 0);

    // Smoothly ramp keyboard steering so turns feel silky
    const rate = keySteerTarget !== 0 ? 7.5 : 10.5;
    const step = clamp(rate * dt, 0, 1);
    this._keySteerSmoothed += (keySteerTarget - this._keySteerSmoothed) * step;
    if (Math.abs(this._keySteerSmoothed) < 0.004 && keySteerTarget === 0) {
      this._keySteerSmoothed = 0;
    }

    const rawSteer = this._steerPointerId !== null ? this._steerValue : this._keySteerSmoothed;
    const sensScale = clamp((Number(this._settings?.steerSensitivity) || 100) / 100, 0.5, 1.5);
    const steer = rawSteer * sensScale;
    const manualPedal = k.has('KeyW') || k.has('ArrowUp') || this._touchPedalIds.size > 0;
    const touchBrake = this._touchBrakeIds.size > 0;
    const brakeRear = (k.has('KeyS') || k.has('ArrowDown') || touchBrake) ? 1 : 0;
    const brakeFront = (k.has('KeyF') || k.has('KeyE')) ? 1 : (touchBrake ? 0.28 : 0);
    const brake = touchBrake ? 0.65 : Math.max(brakeFront * 0.65, brakeRear * 0.55);
    const drift = k.has('ShiftLeft') || k.has('ShiftRight') || this._touchDriftIds.size > 0;
    const autoGas = this._autoGas;
    const pedal = manualPedal || (autoGas && brake <= 0);
    const pump = k.has('Space') || this._touchJumpIds.size > 0;
    const pumpHold = k.has('KeyC') || k.has('ControlLeft') || k.has('ControlRight') || this._touchPumpIds.size > 0;
    const manual = k.has('KeyQ');

    out.steer = clamp(steer, -1, 1);
    out.pedal = pedal;
    out.brake = brake;
    out.brakeFront = brakeFront;
    out.brakeRear = brakeRear;
    out.drift = drift;
    out.pump = pump;
    out.hop = pump;
    out.pumpHold = pumpHold;
    out.manual = manual;
    out.autoGas = autoGas;
    return out;
  }

  updateHUD(state, cameraMode) {
    const s = state && typeof state === 'object' ? state : {};
    const e = this.els;

    if (cameraMode !== undefined && cameraMode !== null) {
      this.setCameraModeLabel(cameraMode, { persist: false });
    }

    // Time (top-left floating timer only)
    if (e.hudTime) {
      const t = s.elapsedSec ?? s.time ?? s.elapsedTime ?? s.stageTime ?? 0;
      const timeText = formatTime(Number(t));
      if (this._lastTimeText !== timeText) {
        this._lastTimeText = timeText;
        e.hudTime.textContent = timeText;
      }
    }

    // Top-center GPU progress track (scaleX) & GPU-translated bike marker rail (0% -> 100%)
    let pct = 0;
    const progVal = Number.isFinite(s.progress01) ? s.progress01 : s.progress;
    if (Number.isFinite(progVal)) {
      pct = progVal <= 1 ? progVal * 100 : progVal;
    } else if (Number.isFinite(s.distance) && Number.isFinite(s.totalDistance) && s.totalDistance > 0) {
      pct = (s.distance / s.totalDistance) * 100;
    }
    pct = clamp(pct, 0, 100);
    const scaleX = (pct / 100).toFixed(4);
    if (e.hudProgressFill && this._lastProgressScale !== scaleX) {
      this._lastProgressScale = scaleX;
      e.hudProgressFill.style.transform = `scaleX(${scaleX})`;
    }
    const markerX = `${pct.toFixed(2)}%`;
    if (this._lastBikeMarkerX !== markerX) {
      this._lastBikeMarkerX = markerX;
      if (e.hudBikeMarkerRail) {
        e.hudBikeMarkerRail.style.transform = `translate3d(${markerX}, 0, 0)`;
      } else if (e.hudBikeMarker) {
        e.hudBikeMarker.style.transform = `translate3d(${markerX}, -50%, 0)`;
      }
    }

    // Clear Pump (C) / Jump (SPACE) Charge bar (hidden when inactive/<=0.02, GPU scaleX)
    if (e.preloadBar && e.preloadFill) {
      const pumpPhase = typeof s.pumpPhase === 'string' ? s.pumpPhase : '';
      const pumpActive = Boolean(s.pumpActive) || pumpPhase === 'compress' || pumpPhase === 'release' || pumpPhase === 'overheld';
      const rawPumpCharge = s.pumpCharge ?? s.pumpCharge01 ?? 0;
      const pumpCharge = Number.isFinite(rawPumpCharge) ? clamp(rawPumpCharge, 0, 1) : 0;
      const rawPumpZone = s.pumpZoneQuality ?? 0;
      const pumpZoneQuality = Number.isFinite(rawPumpZone) ? clamp(rawPumpZone, 0, 1) : 0;
      const rawPreload = s.preload01 ?? s.preload ?? s.hopCharge01 ?? s.hopCharge ?? 0;
      const hopCharge = Number.isFinite(rawPreload) ? clamp(rawPreload, 0, 1) : 0;

      const isPumpMode = pumpActive || (pumpCharge > 0.02 && hopCharge <= 0.02);
      const fill01 = isPumpMode ? Math.max(pumpCharge, hopCharge, pumpPhase === 'release' || pumpPhase === 'overheld' ? 1 : 0) : hopCharge;
      const showPreload = fill01 > 0.02 || pumpActive;

      let barMode = 'hop';
      let labelText = 'ПРЫЖОК (SPACE)';
      if (isPumpMode) {
        if (pumpPhase === 'overheld') {
          barMode = 'pump-overheld';
          labelText = 'ПЕРЕДЕРЖАЛ — ГАСИТ ВЫЛЕТ!';
        } else if (pumpPhase === 'release') {
          barMode = 'pump-ready';
          labelText = 'ОТПУСТИ НА СКАТЕ!';
        } else if (pumpPhase === 'compress') {
          barMode = 'pump-charge';
          labelText = 'СЖАТИЕ...';
        } else if (fill01 >= 0.38 && pumpZoneQuality >= 0.35) {
          barMode = 'pump-ready';
          labelText = 'ОТПУСТИ НА СКАТЕ!';
        } else if (pumpZoneQuality >= 0.35) {
          barMode = 'pump-charge';
          labelText = 'СЖАТИЕ...';
        } else {
          barMode = 'pump-flat';
          labelText = 'ПАМП (C) · СКЛОН / КОНТРУКЛОН';
        }
      }

      if (this._lastPreloadVisible !== showPreload) {
        this._lastPreloadVisible = showPreload;
        if (e.preloadWrap) e.preloadWrap.classList.toggle('is-visible', showPreload);
        e.preloadBar.classList.toggle('is-visible', showPreload);
      }
      if (this._lastPreloadMode !== barMode) {
        this._lastPreloadMode = barMode;
        e.preloadBar.classList.toggle('is-pump-ready', barMode === 'pump-ready');
        e.preloadBar.classList.toggle('is-pump-charge', barMode === 'pump-charge');
        e.preloadBar.classList.toggle('is-pump-flat', barMode === 'pump-flat');
        e.preloadBar.classList.toggle('is-pump-overheld', barMode === 'pump-overheld');
        if (e.preloadWrap) {
          e.preloadWrap.classList.toggle('is-pump-ready', barMode === 'pump-ready');
          e.preloadWrap.classList.toggle('is-pump-flat', barMode === 'pump-flat');
          e.preloadWrap.classList.toggle('is-pump-overheld', barMode === 'pump-overheld');
        }
      }
      if (e.preloadLabel && this._lastPreloadLabel !== labelText) {
        this._lastPreloadLabel = labelText;
        e.preloadLabel.textContent = labelText;
      }
      const preloadScale = fill01.toFixed(4);
      if (this._lastPreloadScale !== preloadScale) {
        this._lastPreloadScale = preloadScale;
        e.preloadFill.style.transform = `scaleX(${preloadScale})`;
      }
    }

    // Speed readout (bottom-left + compact inline top-left pill on short touch landscape)
    const kmh = Number.isFinite(s.speedKmh)
      ? s.speedKmh
      : Number.isFinite(s.speed)
        ? s.speed
        : 0;
    const speedStr = String(Math.max(0, Math.round(kmh)));
    if (this._lastSpeedText !== speedStr) {
      this._lastSpeedText = speedStr;
      if (e.hudSpeed) e.hudSpeed.textContent = speedStr;
      if (e.hudSpeedInlineVal) e.hudSpeedInlineVal.textContent = speedStr;
    }

    // FPV Dynamic Speed Tunnel Vignette (GPU-composited opacity, zero reflow)
    if (e.speedVignette) {
      const isFpv = e.hud
        ? e.hud.classList.contains('is-fpv')
        : String(this._cameraMode).toLowerCase().includes('fpv');
      const vignetteOpacity = isFpv && kmh > 42
        ? clamp(((kmh - 42) / (80 - 42)) * 0.48, 0, 0.48)
        : 0;
      const rounded = vignetteOpacity > 0.004 ? vignetteOpacity.toFixed(3) : '0';
      if (this._lastVignetteOpacity !== rounded) {
        this._lastVignetteOpacity = rounded;
        e.speedVignette.style.opacity = rounded;
      }
    }

    // Minimalist sprint stamina bar (GPU scaleX, synced to both full & compact inline bars)
    const rawStamina = Number.isFinite(s.stamina01) ? s.stamina01 : 1;
    const stamina01 = clamp(rawStamina, 0, 1);
    const staminaScale = `scaleX(${stamina01.toFixed(4)})`;
    const isFull = stamina01 >= 0.99;
    const isDraining = stamina01 < 0.99 && stamina01 > 0.3;
    const isLow = stamina01 <= 0.3;

    if (this._lastStaminaScale !== staminaScale) {
      this._lastStaminaScale = staminaScale;
      if (e.staminaFill) e.staminaFill.style.transform = staminaScale;
      if (e.staminaInlineFill) e.staminaInlineFill.style.transform = staminaScale;
    }
    if (this._lastStaminaFull !== isFull) {
      this._lastStaminaFull = isFull;
      if (e.staminaWrap) e.staminaWrap.classList.toggle('is-full', isFull);
      if (e.staminaInlineWrap) e.staminaInlineWrap.classList.toggle('is-full', isFull);
    }
    if (this._lastStaminaDraining !== isDraining) {
      this._lastStaminaDraining = isDraining;
      if (e.staminaWrap) e.staminaWrap.classList.toggle('is-draining', isDraining);
      if (e.staminaInlineWrap) e.staminaInlineWrap.classList.toggle('is-draining', isDraining);
    }
    if (this._lastStaminaLow !== isLow) {
      this._lastStaminaLow = isLow;
      if (e.staminaWrap) e.staminaWrap.classList.toggle('is-low', isLow);
      if (e.staminaInlineWrap) e.staminaInlineWrap.classList.toggle('is-low', isLow);
    }

    // Live Flow HUD chip (visible whenever flowScore > 0, flowDecay > 0.02, or multiplier > 1.05)
    this._updateFlowHUD(s.flowMultiplier, s.flowDecay, s.flowScore);

    // Live Manual Balance Bar (KeyQ manual: neutral/green -> amber > 0.65 -> rose-red > 0.85)
    if (e.manualBar && e.manualFill) {
      const isManual = Boolean(s.isManual);
      if (this._lastManualVisible !== isManual) {
        this._lastManualVisible = isManual;
        e.manualBar.classList.toggle('is-visible', isManual);
      }
      if (isManual) {
        const rawBal = Number.isFinite(s.manualBalance) ? s.manualBalance : 0;
        const bal = clamp(rawBal, 0, 1);
        const balScale = `scaleX(${bal.toFixed(4)})`;
        if (this._lastManualScale !== balScale) {
          this._lastManualScale = balScale;
          e.manualFill.style.transform = balScale;
        }
        const zone = bal > 0.85 ? 'crit' : bal > 0.65 ? 'warn' : 'ok';
        if (this._lastManualZone !== zone) {
          this._lastManualZone = zone;
          e.manualBar.classList.toggle('is-warn', zone === 'warn');
          e.manualBar.classList.toggle('is-crit', zone === 'crit');
        }
        const stumble = Boolean(s.manualStumble);
        if (this._lastManualStumble !== stumble) {
          this._lastManualStumble = stumble;
          e.manualBar.classList.toggle('is-stumble', stumble);
        }
      }
    }

    // Minimalist Dual-Bar Micro Suspension Travel Meter (F/R 200mm, GPU scaleY)
    if (e.suspWidget && e.suspFillF && e.suspFillR) {
      const rawF = Number.isFinite(s.frontSuspComp) ? s.frontSuspComp : 0;
      const rawR = Number.isFinite(s.rearSuspComp) ? s.rearSuspComp : 0;
      const fScale = `scaleY(${clamp(rawF, 0, 1).toFixed(3)})`;
      const rScale = `scaleY(${clamp(rawR, 0, 1).toFixed(3)})`;
      if (this._lastSuspFScale !== fScale) {
        this._lastSuspFScale = fScale;
        e.suspFillF.style.transform = fScale;
      }
      if (this._lastSuspRScale !== rScale) {
        this._lastSuspRScale = rScale;
        e.suspFillR.style.transform = rScale;
      }
      const rawBottomOut = Number.isFinite(s.bottomOutIntensity) ? s.bottomOutIntensity : 0;
      const isBottomOut = rawBottomOut > 0.35;
      if (this._lastSuspBottomOut !== isBottomOut) {
        this._lastSuspBottomOut = isBottomOut;
        e.suspWidget.classList.toggle('is-bottomout', isBottomOut);
      }
    }

    // Split Brake Telemetry (ПЕР / ЗАД + washout/lock flash, synced to inline mobile-landscape widget)
    if ((e.brakeWidget && e.brakeFillF && e.brakeFillR) || (e.brakeWidgetInline && e.brakeFillFInline && e.brakeFillRInline)) {
      const bf = clamp(Number.isFinite(s.brakeFront) ? s.brakeFront : 0, 0, 1);
      const br = clamp(Number.isFinite(s.brakeRear) ? s.brakeRear : 0, 0, 1);
      const bfScale = `scaleY(${bf.toFixed(3)})`;
      const brScale = `scaleY(${br.toFixed(3)})`;
      if (this._lastBrakeFScale !== bfScale) {
        this._lastBrakeFScale = bfScale;
        if (e.brakeFillF) e.brakeFillF.style.transform = bfScale;
        if (e.brakeFillFInline) e.brakeFillFInline.style.transform = bfScale;
      }
      if (this._lastBrakeRScale !== brScale) {
        this._lastBrakeRScale = brScale;
        if (e.brakeFillR) e.brakeFillR.style.transform = brScale;
        if (e.brakeFillRInline) e.brakeFillRInline.style.transform = brScale;
      }
      const isWashout = (Number.isFinite(s.frontWashout01) ? s.frontWashout01 : 0) > 0.35;
      if (this._lastFrontWashout !== isWashout) {
        this._lastFrontWashout = isWashout;
        const lblF = isWashout ? 'СРЫВ!' : 'ПЕР';
        if (e.brakeColF) e.brakeColF.classList.toggle('is-washout', isWashout);
        if (e.brakeLblF) e.brakeLblF.textContent = lblF;
        if (e.brakeColFInline) e.brakeColFInline.classList.toggle('is-washout', isWashout);
        if (e.brakeLblFInline) e.brakeLblFInline.textContent = lblF;
      }
      const isRearLock = (Number.isFinite(s.rearLock01) ? s.rearLock01 : 0) > 0.4;
      if (this._lastRearLock !== isRearLock) {
        this._lastRearLock = isRearLock;
        const lblR = isRearLock ? 'ЗАНОС' : 'ЗАД';
        if (e.brakeColR) e.brakeColR.classList.toggle('is-lock', isRearLock);
        if (e.brakeLblR) e.brakeLblR.textContent = lblR;
        if (e.brakeColRInline) e.brakeColRInline.classList.toggle('is-lock', isRearLock);
        if (e.brakeLblRInline) e.brakeLblRInline.textContent = lblR;
      }
    }

    // Wobble Alert (#pink-wobble-alert — visible only when wobbleAmp > 0.22)
    if (e.wobbleAlert && e.wobbleFill) {
      const wobbleAmp = Number.isFinite(s.wobbleAmp) ? s.wobbleAmp : 0;
      const showWobble = wobbleAmp > 0.22 && !s.crashed && !this._crashVisible;
      const isTouch = Boolean(this._hasTouch || this._touchVisible || e.hud?.classList?.contains('has-touch'));
      const wobbleText = isTouch ? 'ВОБЛИНГ // ПРИЖМИ (PUMP)' : 'ВОБЛИНГ // ПРИЖМИ (C)';
      if (e.wobbleText && this._lastWobbleText !== wobbleText) {
        this._lastWobbleText = wobbleText;
        e.wobbleText.textContent = wobbleText;
      }
      if (this._lastWobbleVisible !== showWobble) {
        this._lastWobbleVisible = showWobble;
        e.wobbleAlert.classList.toggle('is-visible', showWobble);
        e.wobbleAlert.setAttribute('aria-hidden', showWobble ? 'false' : 'true');
      }
      if (showWobble) {
        const intensity = clamp((wobbleAmp - 0.22) / 0.78, 0.14, 1);
        const wScale = `scaleX(${intensity.toFixed(3)})`;
        if (this._lastWobbleScale !== wScale) {
          this._lastWobbleScale = wScale;
          e.wobbleFill.style.transform = wScale;
        }
      }
    }

    // Delicate Surface Badge (МОКРЫЕ КОРНИ / КОСОГОР)
    if (e.surfaceBadge) {
      const surfKey = s.onWetRoot ? 'wet-root' : (s.onOffCamber ? 'off-camber' : '');
      if (this._lastSurfaceKey !== surfKey) {
        this._lastSurfaceKey = surfKey;
        e.surfaceBadge.classList.toggle('is-visible', Boolean(surfKey));
        e.surfaceBadge.classList.toggle('is-wet-root', surfKey === 'wet-root');
        e.surfaceBadge.classList.toggle('is-off-camber', surfKey === 'off-camber');
        e.surfaceBadge.textContent = surfKey === 'wet-root'
          ? 'МОКРЫЕ КОРНИ'
          : (surfKey === 'off-camber' ? 'КОСОГОР' : '');
      }
    }

    // v36 event-driven callouts with anti-spam cooldown
    const v36Now = typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
    const canEmitV36 = (v36Now - this._lastV36CalloutAt) >= 850;
    const casingSeq = Number.isFinite(s.casingEventSeq) ? s.casingEventSeq : 0;
    const landingType = typeof s.lastLandingType === 'string' ? s.lastLandingType : 'none';
    if (casingSeq !== this._lastCasingSeq) {
      this._lastCasingSeq = casingSeq;
      if (casingSeq > 0 && landingType === 'cased' && canEmitV36) {
        this._lastV36CalloutAt = v36Now;
        this._showCallout('НЕДОЛЁТ! ПРОБОЙ');
      }
    } else if (landingType === 'clean' && this._lastLandingType !== 'clean' && canEmitV36) {
      this._lastV36CalloutAt = v36Now;
      this._showCallout('ЧИСТЫЙ ПРИЁМ');
    }
    this._lastLandingType = landingType;

    const splitChoiceSeq = Number.isFinite(s.splitChoiceSeq) ? s.splitChoiceSeq : 0;
    if (splitChoiceSeq !== this._lastSplitChoiceSeq) {
      this._lastSplitChoiceSeq = splitChoiceSeq;
      if (splitChoiceSeq > 0 && (v36Now - this._lastV36CalloutAt) >= 500) {
        const lineRaw = String(s.activeLineChoice ?? s.splitChoice ?? s.splitLine ?? '').toUpperCase();
        const isALine = lineRaw.includes('PRO') || lineRaw.includes('A-LINE') || lineRaw === 'A' || lineRaw === 'LEFT';
        this._lastV36CalloutAt = v36Now;
        this._showCallout(isALine ? 'A-LINE // РИСК' : 'B-LINE // БЕЗОПАСНО');
      }
    }

    // Minimalist Airborne-Only Pitch/Slope Alignment Horizon (#pink-air-gauge)
    if (e.airGauge) {
      const airTime = Number.isFinite(s.airtime) ? s.airtime : (Number.isFinite(s.airTime) ? s.airTime : 0);
      const isGrounded = (s.isGrounded !== undefined) ? Boolean(s.isGrounded) : Boolean(s.grounded);
      const showAirGauge = !isGrounded && airTime > 0.16 && !s.crashed && !this._crashVisible;
      if (this._lastAirGaugeVisible !== showAirGauge) {
        this._lastAirGaugeVisible = showAirGauge;
        e.airGauge.classList.toggle('is-visible', showAirGauge);
      }
      if (showAirGauge) {
        const targetRad = clamp(Number.isFinite(s.slopePitchTarget) ? s.slopePitchTarget : 0, -0.85, 0.85);
        const bikeRad = clamp(Number.isFinite(s.pitch) ? s.pitch : 0, -0.85, 0.85);
        const targetRot = `rotate(${(-targetRad).toFixed(3)}rad)`;
        const bikeRot = `rotate(${(-bikeRad).toFixed(3)}rad)`;
        if (e.airTargetBar && this._lastAirTargetRot !== targetRot) {
          this._lastAirTargetRot = targetRot;
          e.airTargetBar.style.transform = targetRot;
        }
        if (e.airBikeBar && this._lastAirBikeRot !== bikeRot) {
          this._lastAirBikeRot = bikeRot;
          e.airBikeBar.style.transform = bikeRot;
        }
        const pitchMatch01 = Number.isFinite(s.pitchMatch01) ? s.pitchMatch01 : 0;
        const isMatched = pitchMatch01 >= 0.78;
        if (this._lastAirMatched !== isMatched) {
          this._lastAirMatched = isMatched;
          e.airGauge.classList.toggle('is-matched', isMatched);
        }
        const isScrub = Boolean(s.scrubActive);
        if (this._lastAirScrub !== isScrub) {
          this._lastAirScrub = isScrub;
          e.airGauge.classList.toggle('is-scrub', isScrub);
        }
      } else if (this._lastAirScrub) {
        this._lastAirScrub = false;
        e.airGauge.classList.remove('is-scrub');
      }
    }

    // Floating neon-pink action callout (supports repeated identical callouts)
    const calloutRaw = s.eventCallout ?? s.callout ?? s.eventText ?? s.message ?? '';
    const callout = calloutRaw ? String(calloutRaw) : '';
    const token = s.calloutId ?? s.calloutSeq ?? s.eventId ?? s.calloutTime ?? s.calloutAt;

    if (!callout) {
      this._lastCalloutText = '';
      this._lastCalloutToken = undefined;
      return;
    }

    if (token !== undefined && token !== null) {
      if (token !== this._lastCalloutToken) {
        this._lastCalloutToken = token;
        this._showCallout(callout);
      }
    } else if (callout !== this._lastCalloutText || !this._calloutActive) {
      this._showCallout(callout);
    }
  }

  _retriggerClass(el, removeClasses, addClasses, rafKey) {
    if (!el) return;
    if (this[rafKey] && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this[rafKey]);
      this[rafKey] = 0;
    }
    el.classList.remove(...removeClasses);
    const apply = () => {
      this[rafKey] = 0;
      if (!this._disposed) el.classList.add(...addClasses);
    };
    if (typeof requestAnimationFrame === 'function') {
      this[rafKey] = requestAnimationFrame(apply);
    } else {
      apply();
    }
  }

  _updateFlowHUD(rawMultiplier, rawDecay, rawScore) {
    const e = this.els;
    if (!e.flowChip && !e.flowChipInline) return;

    const mult = Number.isFinite(rawMultiplier) ? clamp(rawMultiplier, 1, 5) : 1;
    const decay = Number.isFinite(rawDecay) ? clamp(rawDecay, 0, 1) : 0;
    const score = Number.isFinite(rawScore) ? Math.max(0, Math.round(rawScore)) : 0;
    const visible = score > 0 || decay > 0.02 || mult > 1.05;

    if (!visible) {
      if (this._lastFlowVisible !== false) {
        this._lastFlowVisible = false;
        if (e.flowChip) e.flowChip.classList.add('pink-hidden');
        if (e.flowChipInline) e.flowChipInline.classList.add('pink-hidden');
      }
      this._lastFlowMultiplier = 1;
      return;
    }

    if (this._lastFlowVisible !== true) {
      this._lastFlowVisible = true;
      if (e.flowChip) e.flowChip.classList.remove('pink-hidden');
      if (e.flowChipInline) e.flowChipInline.classList.remove('pink-hidden');
    }

    const displayNum = Math.abs(mult - Math.round(mult)) < 0.05
      ? String(Math.round(mult))
      : mult.toFixed(1);
    const label = `x${displayNum}`;
    const scoreText = score > 0 ? String(score) : '';
    const decayScale = `scaleX(${decay.toFixed(4)})`;
    const isClimbing = mult > this._lastFlowMultiplier + 0.02;
    this._lastFlowMultiplier = mult;

    const flowTier = mult >= 3.95 ? 'is-tier-4' : mult >= 1.95 ? 'is-tier-2' : 'is-tier-1';
    if (this._lastFlowTier !== flowTier) {
      this._lastFlowTier = flowTier;
      if (e.flowChip) {
        e.flowChip.classList.remove('is-tier-1', 'is-tier-2', 'is-tier-4');
        e.flowChip.classList.add(flowTier);
      }
      if (e.flowChipInline) {
        e.flowChipInline.classList.remove('is-tier-1', 'is-tier-2', 'is-tier-4');
        e.flowChipInline.classList.add(flowTier);
      }
    }

    if (this._lastFlowLabel !== label) {
      this._lastFlowLabel = label;
      if (e.flowVal) e.flowVal.textContent = label;
      if (e.flowValInline) e.flowValInline.textContent = label;
    }
    if (this._lastFlowScoreText !== scoreText) {
      this._lastFlowScoreText = scoreText;
      const showScore = scoreText.length > 0;
      if (e.flowScore) {
        e.flowScore.textContent = scoreText;
        e.flowScore.classList.toggle('pink-hidden', !showScore);
      }
      if (e.flowScoreInline) {
        e.flowScoreInline.textContent = scoreText;
        e.flowScoreInline.classList.toggle('pink-hidden', !showScore);
      }
    }
    if (this._lastFlowDecayScale !== decayScale) {
      this._lastFlowDecayScale = decayScale;
      if (e.flowDecayFill) e.flowDecayFill.style.transform = decayScale;
      if (e.flowDecayFillInline) e.flowDecayFillInline.style.transform = decayScale;
    }

    if (isClimbing) {
      if (this._flowRafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this._flowRafId);
        this._flowRafId = 0;
      }
      if (e.flowChip) e.flowChip.classList.remove('is-climbing');
      if (e.flowChipInline) e.flowChipInline.classList.remove('is-climbing');
      const addPulse = () => {
        this._flowRafId = 0;
        if (this._disposed) return;
        if (e.flowChip) e.flowChip.classList.add('is-climbing');
        if (e.flowChipInline) e.flowChipInline.classList.add('is-climbing');
      };
      if (typeof requestAnimationFrame === 'function') {
        this._flowRafId = requestAnimationFrame(addPulse);
      } else {
        addPulse();
      }
      if (this._flowPulseTimer) clearTimeout(this._flowPulseTimer);
      this._flowPulseTimer = setTimeout(() => {
        if (e.flowChip) e.flowChip.classList.remove('is-climbing');
        if (e.flowChipInline) e.flowChipInline.classList.remove('is-climbing');
      }, 360);
    }
  }

  setSplitPip(sectorIndex, deltaSec) {
    const pips = this.els.splitPips;
    if (!Array.isArray(pips) || pips.length === 0) return;
    if (!Number.isFinite(sectorIndex) || !Number.isFinite(deltaSec)) return;

    const idx = Math.round(sectorIndex);
    if (idx < 0 || idx >= pips.length) return;
    const pip = pips[idx];
    if (!pip) return;

    pip.classList.remove('is-faster', 'is-slower');
    pip.classList.add(deltaSec <= 0 ? 'is-faster' : 'is-slower');
  }

  _resetSplitPips() {
    const pips = this.els.splitPips;
    if (!Array.isArray(pips)) return;
    for (const pip of pips) {
      if (pip) pip.classList.remove('is-faster', 'is-slower');
    }
  }

  resetRun() {
    if (this.els.hud) {
      this.els.hud.classList.remove('is-crashed');
    }
    this._resetSplitPips();
    this._lastFlowMultiplier = 1;
    this._lastFlowVisible = null;
    this._lastFlowLabel = '';
    this._lastFlowScoreText = '';
    this._lastFlowDecayScale = '';
    this._lastFlowTier = '';
    this._lastTimeText = '';
    this._lastSpeedText = '';
    this._lastProgressScale = '';
    this._lastBikeMarkerX = '';
    this._lastPreloadVisible = null;
    this._lastPreloadScale = '';
    this._lastStaminaScale = '';
    this._lastStaminaFull = null;
    this._lastStaminaDraining = null;
    this._lastStaminaLow = null;
    this._lastManualVisible = null;
    this._lastManualScale = '';
    this._lastManualZone = '';
    this._lastManualStumble = null;
    if (this._flowPulseTimer) {
      clearTimeout(this._flowPulseTimer);
      this._flowPulseTimer = null;
    }
    if (this._calloutTimer) {
      clearTimeout(this._calloutTimer);
      this._calloutTimer = null;
    }
    if (this._splitTimer) {
      clearTimeout(this._splitTimer);
      this._splitTimer = null;
    }
    if (this._splitBannerTimer) {
      clearTimeout(this._splitBannerTimer);
      this._splitBannerTimer = null;
    }
    if (this._flowRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._flowRafId);
      this._flowRafId = 0;
    }
    if (this._splitRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._splitRafId);
      this._splitRafId = 0;
    }
    if (this._splitBannerRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._splitBannerRafId);
      this._splitBannerRafId = 0;
    }
    if (this._calloutRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._calloutRafId);
      this._calloutRafId = 0;
    }
    if (this.els.flowChip) {
      this.els.flowChip.classList.add('pink-hidden');
      this.els.flowChip.classList.remove('is-climbing', 'is-tier-1', 'is-tier-2', 'is-tier-4');
    }
    if (this.els.flowChipInline) {
      this.els.flowChipInline.classList.add('pink-hidden');
      this.els.flowChipInline.classList.remove('is-climbing', 'is-tier-1', 'is-tier-2', 'is-tier-4');
    }
    if (this.els.manualBar) {
      this.els.manualBar.classList.remove('is-visible', 'is-warn', 'is-crit', 'is-stumble');
    }
    if (this.els.manualFill) {
      this.els.manualFill.style.transform = 'scaleX(0)';
    }
    this._lastSuspFScale = '';
    this._lastSuspRScale = '';
    this._lastSuspBottomOut = null;
    if (this.els.suspWidget) {
      this.els.suspWidget.classList.remove('is-bottomout');
    }
    if (this.els.suspFillF) {
      this.els.suspFillF.style.transform = 'scaleY(0)';
    }
    if (this.els.suspFillR) {
      this.els.suspFillR.style.transform = 'scaleY(0)';
    }
    this._lastBrakeFScale = '';
    this._lastBrakeRScale = '';
    this._lastFrontWashout = null;
    this._lastRearLock = null;
    this._lastWobbleVisible = null;
    this._lastWobbleScale = '';
    this._lastWobbleText = '';
    this._lastSurfaceKey = '';
    this._lastCasingSeq = 0;
    this._lastLandingType = 'none';
    this._lastSplitChoiceSeq = 0;
    this._lastV36CalloutAt = 0;
    if (this.els.brakeFillF) this.els.brakeFillF.style.transform = 'scaleY(0)';
    if (this.els.brakeFillR) this.els.brakeFillR.style.transform = 'scaleY(0)';
    if (this.els.brakeColF) this.els.brakeColF.classList.remove('is-washout');
    if (this.els.brakeColR) this.els.brakeColR.classList.remove('is-lock');
    if (this.els.brakeLblF) this.els.brakeLblF.textContent = 'ПЕР';
    if (this.els.brakeLblR) this.els.brakeLblR.textContent = 'ЗАД';
    if (this.els.brakeFillFInline) this.els.brakeFillFInline.style.transform = 'scaleY(0)';
    if (this.els.brakeFillRInline) this.els.brakeFillRInline.style.transform = 'scaleY(0)';
    if (this.els.brakeColFInline) this.els.brakeColFInline.classList.remove('is-washout');
    if (this.els.brakeColRInline) this.els.brakeColRInline.classList.remove('is-lock');
    if (this.els.brakeLblFInline) this.els.brakeLblFInline.textContent = 'ПЕР';
    if (this.els.brakeLblRInline) this.els.brakeLblRInline.textContent = 'ЗАД';
    if (this.els.wobbleAlert) {
      this.els.wobbleAlert.classList.remove('is-visible');
      this.els.wobbleAlert.setAttribute('aria-hidden', 'true');
    }
    if (this.els.wobbleFill) this.els.wobbleFill.style.transform = 'scaleX(0)';
    if (this.els.surfaceBadge) {
      this.els.surfaceBadge.classList.remove('is-visible', 'is-wet-root', 'is-off-camber');
      this.els.surfaceBadge.textContent = '';
    }
    this._resetAirGauge();
    if (this.els.calloutPill) {
      this.els.calloutPill.classList.remove('is-visible', 'is-emerald', 'is-amber', 'is-orange', 'is-rose');
    }
    this._lastCalloutText = '';
    this._lastCalloutToken = undefined;
    this._calloutActive = false;
    if (this.els.splitDelta) {
      this.els.splitDelta.classList.remove('is-visible', 'is-faster', 'is-slower');
    }
    this._hideSplitBanner();
    this.hideCrashOverlay();
  }

  _hideSplitBanner() {
    if (this._splitBannerTimer) {
      clearTimeout(this._splitBannerTimer);
      this._splitBannerTimer = null;
    }
    if (this._splitBannerRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._splitBannerRafId);
      this._splitBannerRafId = 0;
    }
    if (this.els.splitBanner) {
      this.els.splitBanner.classList.remove('is-visible', 'is-ahead', 'is-behind', 'is-even', 'is-author-pace');
    }
  }

  setPaceTarget({ tier = 'gold', label = '', targetSec = null, isPb = false } = {}) {
    const pill = this.els.pacePill;
    if (!pill) return;

    const sec = Number(targetSec);
    pill.classList.remove('is-author', 'is-gold', 'is-silver', 'is-bronze', 'is-pb', 'is-hidden');

    if (!Number.isFinite(sec) || sec <= 0) {
      pill.classList.add('is-hidden');
      return;
    }

    const normTier = _normalizeMedalTier(tier);
    if (isPb) {
      pill.classList.add('is-pb');
    } else if (normTier !== 'none') {
      pill.classList.add(`is-${normTier}`);
    }

    const iconEl = pill.querySelector('.pink-pace-medal-icon');
    const labelEl = pill.querySelector('.pink-pace-label');
    const timeEl = pill.querySelector('.pink-pace-time');

    if (iconEl) {
      iconEl.innerHTML = _renderMedalSvg(isPb ? (normTier !== 'none' ? normTier : 'gold') : normTier, 14);
    }
    if (labelEl) {
      const displayLabel = label
        ? String(label).trim().toUpperCase()
        : (isPb ? 'PB' : (MEDAL_SHORT_LABELS[normTier] || 'ЗОЛОТО'));
      labelEl.textContent = displayLabel;
    }
    if (timeEl) {
      timeEl.textContent = formatTime(sec);
    }
  }

  _resetAirGauge() {
    this._lastAirGaugeVisible = null;
    this._lastAirTargetRot = '';
    this._lastAirBikeRot = '';
    this._lastAirMatched = null;
    this._lastAirScrub = null;
    if (this.els.airGauge) {
      this.els.airGauge.classList.remove('is-visible', 'is-matched', 'is-scrub');
    }
    if (this.els.airTargetBar) {
      this.els.airTargetBar.style.transform = 'rotate(0rad)';
    }
    if (this.els.airBikeBar) {
      this.els.airBikeBar.style.transform = 'rotate(0rad)';
    }
  }

  showCallout(text) {
    if (!text) return;
    this._showCallout(String(text));
  }

  showSplitDelta(sectorIdxOrOpts, maybeDeltaSec) {
    let sectorIndex1 = 1;
    let totalSectors = 5;
    let sectorName = '';
    let deltaSec = NaN;
    let splitTimeSec = null;
    let refLabel = '';
    let isAuthorPace = false;

    if (sectorIdxOrOpts && typeof sectorIdxOrOpts === 'object') {
      const opts = sectorIdxOrOpts;
      const rawTotal = Number(opts.totalSectors);
      totalSectors = Number.isFinite(rawTotal) && rawTotal > 0 ? Math.round(rawTotal) : 5;
      if (Number.isFinite(Number(opts.sectorNumber))) {
        sectorIndex1 = Math.max(1, Math.round(Number(opts.sectorNumber)));
      } else if (Number.isFinite(Number(opts.sectorIndex))) {
        // Accept 0-based sectorIndex (0..totalSectors-1) -> 1-based display
        sectorIndex1 = Math.max(1, Math.round(Number(opts.sectorIndex)) + 1);
      }
      sectorName = typeof opts.sectorName === 'string' ? opts.sectorName.trim() : '';
      deltaSec = Number(opts.deltaSec);
      const rawSplitTime = Number(opts.splitTimeSec);
      splitTimeSec = Number.isFinite(rawSplitTime) && rawSplitTime >= 0 ? rawSplitTime : null;
      refLabel = typeof opts.refLabel === 'string' ? opts.refLabel.trim() : '';
      isAuthorPace = Boolean(opts.isAuthorPace);
    } else {
      sectorIndex1 = Number.isFinite(sectorIdxOrOpts) ? Math.max(1, Math.round(sectorIdxOrOpts)) : 1;
      deltaSec = Number(maybeDeltaSec);
    }

    if (!Number.isFinite(deltaSec)) return;

    const absDelta = Math.abs(deltaSec);
    const isEven = absDelta <= 0.005;
    const isAhead = !isEven && deltaSec < 0;
    const sign = isEven ? '' : (isAhead ? '-' : '+');
    const deltaFormatted = `${sign}${absDelta.toFixed(2)}`;

    // Sync legacy compact pill in top-left meta row
    const el = this.els.splitDelta;
    if (el) {
      el.textContent = `С${sectorIndex1} ${deltaFormatted} с`;
      this._retriggerClass(
        el,
        ['is-faster', 'is-slower', 'is-visible'],
        [isAhead || isEven ? 'is-faster' : 'is-slower', 'is-visible'],
        '_splitRafId'
      );
      if (this._splitTimer) clearTimeout(this._splitTimer);
      this._splitTimer = setTimeout(() => {
        el.classList.remove('is-visible');
      }, 2200);
    }

    // Sync the matching sector checkpoint pip (1-based sectorIndex1 -> 0-based pip index)
    const maxPips = Array.isArray(this.els.splitPips) ? this.els.splitPips.length : 0;
    if (sectorIndex1 >= 1 && sectorIndex1 <= maxPips) {
      this.setSplitPip(sectorIndex1 - 1, deltaSec);
    }

    // Trackmania Broadcast Split Delta Banner (#pink-split-banner)
    const banner = this.els.splitBanner;
    if (banner) {
      const sectorEl = banner.querySelector('.pink-split-sector');
      const refEl = banner.querySelector('.pink-split-ref');
      const deltaEl = banner.querySelector('.pink-split-delta');
      const rawEl = banner.querySelector('.pink-split-raw');

      if (sectorEl) {
        const base = `СЕКТОР ${sectorIndex1} / ${totalSectors}`;
        sectorEl.textContent = sectorName ? `${base} · ${sectorName.toUpperCase()}` : base;
      }
      if (refEl) {
        const rawRef = refLabel ? refLabel.toUpperCase() : 'VS PB';
        refEl.textContent = rawRef.replace(/\bVS\b/g, 'ПРОТИВ');
      }
      if (deltaEl) {
        deltaEl.textContent = deltaFormatted;
      }
      if (rawEl) {
        rawEl.textContent = splitTimeSec !== null ? formatTime(splitTimeSec) : '';
      }

      const addClasses = ['is-visible', isEven ? 'is-even' : (isAhead ? 'is-ahead' : 'is-behind')];
      if (isAuthorPace) addClasses.push('is-author-pace');

      this._retriggerClass(
        banner,
        ['is-visible', 'is-ahead', 'is-behind', 'is-even', 'is-author-pace'],
        addClasses,
        '_splitBannerRafId'
      );

      if (this._splitBannerTimer) clearTimeout(this._splitBannerTimer);
      this._splitBannerTimer = setTimeout(() => {
        banner.classList.remove('is-visible', 'is-ahead', 'is-behind', 'is-even', 'is-author-pace');
      }, 2700);
    }
  }

  _localizeCallout(raw) {
    const text = String(raw || '').trim();
    if (!text) return '';

    // Suppress tape-tear callouts completely
    if (/ЛЕНТА\s*ПОРВАНА|TAPE\s*TEAR|TAPE\s*BROKEN|TAPE\s*RIP/i.test(text)) {
      return '';
    }

    const hadBang = /!+$/.test(text);
    const normalized = text.toUpperCase().replace(/!+$/, '').trim();

    // Handle dynamic CRASH! +X.XXs format
    const crashMatch = normalized.match(/^CRASH!?\s*([+-]?\d+(?:\.\d+)?)\s*S?$/);
    if (crashMatch) {
      const val = crashMatch[1];
      const sign = val.startsWith('+') || val.startsWith('-') ? '' : '+';
      return `ПАДЕНИЕ! ${sign}${val} с`;
    }

    const map = {
      'PRO LINE': 'ПРО-ЛИНИЯ!',
      'ПРО-ЛИНИЯ': 'ПРО-ЛИНИЯ!',
      'В СКЛОН': 'В СКЛОН!',
      'ON ANGLE': 'В УГОЛ!',
      'В УГОЛ': 'В УГОЛ!',
      'SCRUB': 'СКРАБ!',
      'СКРАБ': 'СКРАБ!',
      'GHOST': 'ПРИЗРАК',
      'BEST': 'ЛУЧШЕЕ',
      'NEW PB': 'НОВЫЙ РЕКОРД!',
      'PB': 'РЕКОРД!',
      'CLEAN RUN': 'ЧИСТЫЙ ЗАЕЗД!',
      'NO CRASH': 'БЕЗ ПАДЕНИЙ!',
      'AIR TIME': 'ВОЗДУХ!',
      'BIG AIR': 'ПОЛЁТ!',
      'COUNTER-PUMP': 'КОНТР-ПАМП!',
      'COUNTER PUMP': 'КОНТР-ПАМП!',
      'КОНТР-ПАМП': 'КОНТР-ПАМП!',
      'PUMP': 'ПАМП!',
      'PERFECT PUMP': 'ИДЕАЛЬНЫЙ ПАМП!',
      'CLEAN LANDING': 'ЧИСТОЕ ПРИЗЕМЛЕНИЕ!',
      'CLEAN WHIP': 'ЧИСТЫЙ ВИП!',
      'ЧИСТЫЙ ВИП': 'ЧИСТЫЙ ВИП!',
      'STOMPED': 'ИДЕАЛЬНЫЙ ПРИЗЕМ!',
      'HARD LANDING': 'ЖЁСТКИЙ УДАР!',
      'OVERCOOK': 'ПЕРЕБОР!',
      'BERM FLOW': 'КОНТРУКЛОН!',
      'DRIFT': 'ДРИФТ!',
      'MANUAL': 'МАНУАЛ!',
      'WALL-RIDE': 'ВОЛЛРАЙД!',
      'ROCK GARDEN': 'КАМЕННАЯ СЕКЦИЯ!',
      'SKETCHY WHIP': 'КРИВОЙ ВИП!',
      'WHIP WASHOUT': 'СРЫВ НА ВИПЕ!',
      'LOOPED OUT': 'ПЕРЕВОРОТ!',
      'CRASH': 'ПАДЕНИЕ!',
    };
    if (map[normalized]) return map[normalized];

    let out = text
      .replace(/\bNEW PB\b/gi, 'НОВЫЙ РЕКОРД')
      .replace(/\bPRO LINE\b/gi, 'ПРО-ЛИНИЯ')
      .replace(/\bCLEAN WHIP\b/gi, 'ЧИСТЫЙ ВИП')
      .replace(/\bCLEAN LANDING\b/gi, 'ЧИСТОЕ ПРИЗЕМЛЕНИЕ')
      .replace(/\bHARD LANDING\b/gi, 'ЖЁСТКИЙ УДАР')
      .replace(/\bSTOMPED\b/gi, 'ИДЕАЛЬНЫЙ ПРИЗЕМ')
      .replace(/\bOVERCOOK\b/gi, 'ПЕРЕБОР')
      .replace(/\bBERM FLOW\b/gi, 'КОНТРУКЛОН')
      .replace(/\bAIR TIME\b/gi, 'ВОЗДУХ')
      .replace(/\bBIG AIR\b/gi, 'ПОЛЁТ')
      .replace(/\bCRASH!?\s*([+-]?\d+(?:\.\d+)?)\s*s\b/gi, 'ПАДЕНИЕ! $1 с')
      .replace(/\bCRASH\b/gi, 'ПАДЕНИЕ')
      .replace(/\bSCRUB\b/gi, 'СКРАБ')
      .replace(/\bON ANGLE\b/gi, 'В УГОЛ')
      .replace(/\bDRIFT\b/gi, 'ДРИФТ')
      .replace(/\bMANUAL\b/gi, 'МАНУАЛ')
      .replace(/\bWALL-RIDE\b/gi, 'ВОЛЛРАЙД')
      .replace(/\bROCK GARDEN\b/gi, 'КАМЕННАЯ СЕКЦИЯ')
      .replace(/\bSKETCHY WHIP\b/gi, 'КРИВОЙ ВИП')
      .replace(/\bWHIP WASHOUT\b/gi, 'СРЫВ НА ВИПЕ')
      .replace(/\bLOOPED OUT\b/gi, 'ПЕРЕВОРОТ')
      .replace(/\bCOUNTER[\s-]+PUMP\b/gi, 'КОНТР-ПАМП')
      .replace(/\bPUMP\b/gi, 'ПАМП')
      .replace(/\bGHOST\b/gi, 'ПРИЗРАК')
      .replace(/\bBEST\b/gi, 'ЛУЧШЕЕ')
      .replace(/\bPB\b/gi, 'РЕКОРД')
      .replace(/(\d+(?:\.\d+)?)\s*[sсС](?=$|[\s!.,])/gi, '$1 с')
      .replace(/\bS([1-9])\b/g, 'С$1');

    if (hadBang && !out.endsWith('!')) {
      out += '!';
    }
    return out;
  }

  _classifyCalloutTone(raw) {
    const normalized = String(raw || '').trim().toUpperCase().replace(/!+$/, '').trim();
    if (
      normalized.includes('НЕДОЛЁТ') ||
      normalized.includes('НЕДОЛЕТ') ||
      normalized.includes('ПРОБОЙ') ||
      normalized.includes('СРЫВ')
    ) {
      return 'is-orange';
    }
    if (
      normalized.startsWith('CRASH') ||
      normalized.includes('ПАДЕНИЕ') ||
      normalized.includes('OVERCOOK') ||
      normalized.includes('ПЕРЕБОР') ||
      normalized.includes('HARD LANDING') ||
      normalized.includes('ЖЁСТКИЙ') ||
      normalized.includes('DRIFT') ||
      normalized.includes('ДРИФТ') ||
      normalized.includes('SCRUB') ||
      normalized.includes('СКРАБ') ||
      normalized.includes('A-LINE')
    ) {
      return 'is-rose';
    }
    if (
      normalized.includes('PUMP') ||
      normalized.includes('ПАМП') ||
      normalized.includes('BIG AIR') ||
      normalized.includes('AIR TIME') ||
      normalized.includes('ПОЛЁТ') ||
      normalized.includes('ВОЗДУХ')
    ) {
      return 'is-amber';
    }
    if (
      normalized.includes('CLEAN') ||
      normalized.includes('STOMPED') ||
      normalized.includes('BERM') ||
      normalized.includes('PRO LINE') ||
      normalized.includes('NEW PB') ||
      normalized === 'PB' ||
      normalized === 'BEST' ||
      normalized.includes('ЧИСТ') ||
      normalized.includes('ИДЕАЛЬНЫЙ') ||
      normalized.includes('КОНТРУКЛОН') ||
      normalized.includes('ПРО-ЛИНИЯ') ||
      normalized.includes('В СКЛОН') ||
      normalized.includes('В УГОЛ') ||
      normalized.includes('ON ANGLE') ||
      normalized.includes('РЕКОРД') ||
      normalized.includes('B-LINE') ||
      normalized.includes('БЕЗОПАСНО')
    ) {
      return 'is-emerald';
    }
    return 'is-rose';
  }

  _showCallout(text) {
    if (this._crashVisible) return;
    const pill = this.els.calloutPill;
    if (!pill) return;
    const localized = this._localizeCallout(text);
    if (!localized) return;
    const toneClass = this._classifyCalloutTone(text);

    if (/^(ПРО-ЛИНИЯ|В СКЛОН|СКРАБ|ЧИСТЫЙ ВИП|В УГОЛ)!?$/i.test(localized.trim())) {
      const nowMs = typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
      if (nowMs - this._lastBonusUiSoundAt >= 350) {
        this._lastBonusUiSoundAt = nowMs;
        this._emitUiSound('bonus');
      }
    }

    this._calloutCounter += 1;
    this._lastCalloutText = text;
    this._calloutActive = true;
    pill.dataset.calloutSeq = String(this._calloutCounter);
    pill.textContent = localized;
    this._retriggerClass(
      pill,
      ['is-visible', 'is-emerald', 'is-amber', 'is-orange', 'is-rose'],
      [toneClass, 'is-visible'],
      '_calloutRafId'
    );

    if (this._calloutTimer) clearTimeout(this._calloutTimer);
    this._calloutTimer = setTimeout(() => {
      pill.classList.remove('is-visible');
      this._lastCalloutText = '';
      this._calloutActive = false;
    }, 1850);
  }

  showPauseScreen() {
    const wasPaused = this._isPaused;
    this._isPaused = true;
    this._clearAllInputs();
    if (!wasPaused && typeof document !== 'undefined') {
      this._pausePrevFocus = document.activeElement || null;
    }
    if (this.els.pauseOverlay) this.els.pauseOverlay.classList.remove('pink-hidden');
    if (this.els.touchControls) this.els.touchControls.classList.add('pink-hidden');
    this._updateTouchPrefLabel();
    if (!wasPaused && this.els.pauseOverlay && !this._settingsOpen) {
      this._focusFirstInModal(this.els.pauseOverlay);
    }
  }

  hidePauseScreen() {
    const wasPaused = this._isPaused;
    this._isPaused = false;
    if (this.els.pauseOverlay) this.els.pauseOverlay.classList.add('pink-hidden');
    if (this.els.touchControls && this._isRidingVisible()) {
      this.els.touchControls.classList.toggle('pink-hidden', !this._touchVisible);
    }
    if (wasPaused && !this._settingsOpen) {
      this._restoreFocus(this._pausePrevFocus);
      this._pausePrevFocus = null;
    }
  }

  togglePause() {
    if (this._isPaused) {
      this._resumeFromPause();
    } else if (this._isRidingVisible()) {
      this.showPauseScreen();
      if (typeof this.callbacks.onPause === 'function') this.callbacks.onPause();
    }
  }

  isPaused() {
    return this._isPaused;
  }

  _setPhotoPresetUI(preset) {
    const key = String(preset || 'hero');
    this._photoPreset = key;
    const btns = this.els.photoPresetBtns;
    if (Array.isArray(btns)) {
      for (const btn of btns) {
        const match = (btn.dataset?.photoPreset || btn.getAttribute('data-photo-preset')) === key;
        btn.classList.toggle('is-active', match);
        btn.setAttribute('aria-pressed', match ? 'true' : 'false');
      }
    }
  }

  _setPhotoUiHidden(hidden) {
    this._photoUiHidden = Boolean(hidden);
    if (this.els.photoBar) {
      this.els.photoBar.classList.toggle('pink-hidden', !this._photoModeActive || this._photoUiHidden);
    }
    if (this.els.photoRestorePill) {
      this.els.photoRestorePill.classList.toggle('pink-hidden', !this._photoModeActive || !this._photoUiHidden);
    }
  }

  setPhotoModeActive(active, initialParams = null) {
    const next = Boolean(active);
    const e = this.els;
    const wasActive = this._photoModeActive;
    this._photoModeActive = next;

    if (next) {
      this._clearAllInputs();
      this.closeSettings();
      if (!wasActive && e.hud) {
        this._photoHudWasHidden = e.hud.classList.contains('pink-hidden');
      }
      if (initialParams && typeof initialParams === 'object') {
        if (typeof initialParams.preset === 'string' && initialParams.preset) {
          this._photoParams.preset = initialParams.preset;
          this._setPhotoPresetUI(initialParams.preset);
        }
        const fovVal = Number(initialParams.fov);
        if (Number.isFinite(fovVal)) {
          const fov = clamp(Math.round(fovVal), 28, 85);
          this._photoParams.fov = fov;
          if (e.photoFov) e.photoFov.value = String(fov);
          if (e.photoFovVal) e.photoFovVal.textContent = `${fov}°`;
        }
        const rollVal = Number(initialParams.rollDeg ?? initialParams.roll);
        if (Number.isFinite(rollVal)) {
          const rollDeg = clamp(Math.round(rollVal), -25, 25);
          this._photoParams.rollDeg = rollDeg;
          if (e.photoRoll) e.photoRoll.value = String(rollDeg);
          if (e.photoRollVal) e.photoRollVal.textContent = `${rollDeg}°`;
        }
        const zoomVal = Number(initialParams.distance ?? initialParams.zoom);
        if (Number.isFinite(zoomVal)) {
          const distance = clamp(Math.round(zoomVal * 10) / 10, 1.6, 12);
          this._photoParams.distance = distance;
          if (e.photoZoom) e.photoZoom.value = String(distance);
          if (e.photoZoomVal) e.photoZoomVal.textContent = `${distance.toFixed(1)} м`;
        }
      } else {
        this._setPhotoPresetUI(this._photoParams.preset || 'hero');
      }
      if (e.pauseOverlay) e.pauseOverlay.classList.add('pink-hidden');
      if (e.hud) e.hud.classList.add('pink-hidden');
      if (e.touchControls) e.touchControls.classList.add('pink-hidden');
      this._setPhotoUiHidden(false);
    } else {
      this._setPhotoUiHidden(false);
      if (e.photoBar) e.photoBar.classList.add('pink-hidden');
      if (e.photoRestorePill) e.photoRestorePill.classList.add('pink-hidden');
      if (wasActive && e.hud && !this._photoHudWasHidden) {
        e.hud.classList.remove('pink-hidden');
      }
      if (this._isPaused) {
        if (e.pauseOverlay) e.pauseOverlay.classList.remove('pink-hidden');
        if (e.touchControls) e.touchControls.classList.add('pink-hidden');
      } else if (e.touchControls && this._isRidingVisible()) {
        e.touchControls.classList.toggle('pink-hidden', !this._touchVisible);
      }
    }
  }

  _getDifficultyClass(track) {
    const lvl = Number(track?.difficultyLevel);
    if (lvl >= 3) return 'is-diff-3';
    if (lvl === 2) return 'is-diff-2';
    const d = String(track?.difficulty || '').toLowerCase();
    if (d.includes('экстр') || d.includes('extreme')) return 'is-diff-3';
    if (d.includes('высок') || d.includes('hard') || d.includes('high')) return 'is-diff-2';
    return 'is-diff-1';
  }

  _renderTrackSelector() {
    const wrap = this.els.trackSelector;
    const grid = this.els.trackGrid;
    if (!wrap || !grid) return;

    if (!Array.isArray(this._tracks) || this._tracks.length === 0) {
      grid.innerHTML = '';
      wrap.classList.add('pink-hidden');
      return;
    }

    const html = this._tracks.map((track) => {
      const id = String(track.id || '');
      const name = track.name || id;
      const diff = track.difficulty || 'Средняя';
      const diffCls = this._getDifficultyClass(track);
      const duration = track.approxDurationLabel
        ? `~${track.approxDurationLabel}`
        : (Number.isFinite(track.goldSec) ? `~${formatGoalTime(track.goldSec)}` : '~2:00');
      const lenKm = Number.isFinite(track.approxLengthKm)
        ? `${track.approxLengthKm.toFixed(track.approxLengthKm % 1 === 0 ? 1 : 2).replace(/\.0$/, '')} км`
        : '';
      const drop = Number.isFinite(track.dropM) ? `↓${Math.round(track.dropM)}м` : '';
      const statsParts = [duration, lenKm, drop].filter(Boolean);
      const isSelected = id === this._activeTrackId;

      const rec = this._recordsByTrack && this._recordsByTrack[id] ? this._recordsByTrack[id] : null;
      const tier = _normalizeMedalTier(rec?.bestMedal ?? rec?.medalTier ?? rec?.medal ?? 'none');
      const pbSec = Number(rec?.bestTimeSec ?? rec?.pbTimeSec ?? rec?.pbSec);
      const hasPb = Number.isFinite(pbSec) && pbSec > 0;
      const pbMetaText = hasPb
        ? `PB ${formatTime(pbSec)}`
        : (Number.isFinite(track.goldSec) && track.goldSec > 0 ? `ЗОЛОТО ${formatTime(track.goldSec)}` : '');

      return (
        `<button type="button" class="pink-track-card${isSelected ? ' is-selected' : ''}" data-track-id="${escapeHtml(id)}" aria-pressed="${isSelected ? 'true' : 'false'}">` +
          `<div class="pink-track-card-top">` +
            `<span class="pink-track-card-name">${escapeHtml(name)}</span>` +
            `<span class="pink-track-badge ${diffCls}">${escapeHtml(diff)}</span>` +
          `</div>` +
          _renderTrackElevationSvg(id) +
          `<div class="pink-track-card-stats pink-tabular">${escapeHtml(statsParts.join(' • '))}</div>` +
          `<div class="pink-track-card-footer pink-track-medal-row">` +
            `<span class="pink-medal-chip tier-${tier}">` +
              _renderMedalSvg(tier, 14) +
              `<span class="pink-medal-tier-name">${escapeHtml(MEDAL_SHORT_LABELS[tier])}</span>` +
            `</span>` +
            `<span class="pink-track-pb-meta pink-tabular">${escapeHtml(pbMetaText)}</span>` +
          `</div>` +
        `</button>`
      );
    }).join('');

    grid.innerHTML = html;
    wrap.classList.remove('pink-hidden');
  }

  updateTrackRecords(recordsByTrack = {}, trackCatalogList = null) {
    this._recordsByTrack = recordsByTrack && typeof recordsByTrack === 'object' ? { ...recordsByTrack } : {};
    const catalog = Array.isArray(trackCatalogList) && trackCatalogList.length > 0
      ? trackCatalogList
      : this._tracks;
    const grid = this.els.trackGrid;
    if (!grid) return;

    const cards = grid.querySelectorAll('.pink-track-card');
    cards.forEach((card) => {
      const trackId = card.dataset.trackId;
      if (!trackId) return;
      const track = Array.isArray(catalog) ? catalog.find((t) => t && t.id === trackId) : null;
      const rec = this._recordsByTrack[trackId] || null;
      const pbSec = Number(rec?.bestTimeSec ?? rec?.pbTimeSec ?? rec?.pbSec);
      const hasPb = Number.isFinite(pbSec) && pbSec > 0;
      const tier = _normalizeMedalTier(rec?.bestMedal ?? rec?.medalTier ?? rec?.medal ?? 'none');
      const pbMetaText = hasPb
        ? `PB ${formatTime(pbSec)}`
        : (track && Number.isFinite(track.goldSec) && track.goldSec > 0 ? `ЗОЛОТО ${formatTime(track.goldSec)}` : '');

      let row = card.querySelector('.pink-track-medal-row');
      if (!row) {
        row = document.createElement('div');
        row.className = 'pink-track-medal-row';
        card.appendChild(row);
      }
      row.innerHTML =
        `<span class="pink-medal-chip tier-${tier}">` +
          _renderMedalSvg(tier, 14) +
          `<span class="pink-medal-tier-name">${escapeHtml(MEDAL_SHORT_LABELS[tier])}</span>` +
        `</span>` +
        `<span class="pink-track-pb-meta pink-tabular">${escapeHtml(pbMetaText)}</span>`;
    });
  }

  _syncTrackSelectorSelection() {
    const grid = this.els.trackGrid;
    if (!grid) return;
    const cards = grid.querySelectorAll('.pink-track-card');
    cards.forEach((card) => {
      const selected = card.dataset.trackId === this._activeTrackId;
      card.classList.toggle('is-selected', selected);
      card.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  }

  _renderCheckpointPips(trackConfig) {
    const trackEl = this.els.progressTrack;
    if (!trackEl) return;

    const existing = trackEl.querySelectorAll('.pink-progress-pip');
    existing.forEach((node) => node.remove());

    const checkpoints = Array.isArray(trackConfig?.checkpoints) ? trackConfig.checkpoints : null;
    const startZ = Number.isFinite(Number(trackConfig?.startZ)) ? Number(trackConfig.startZ) : 0;
    const finishZ = Number.isFinite(Number(trackConfig?.finishZ)) && Number(trackConfig.finishZ) > startZ
      ? Number(trackConfig.finishZ)
      : (startZ + 1860);
    const spanZ = Math.max(1, finishZ - startZ);
    const anchor = this.els.hudBikeMarkerRail || null;

    if (checkpoints && checkpoints.length > 0) {
      for (let i = 0; i < checkpoints.length; i++) {
        const cpZ = Number(checkpoints[i]);
        if (!Number.isFinite(cpZ)) continue;
        const pct = clamp(((cpZ - startZ) / spanZ) * 100, 2, 98);
        const pip = document.createElement('div');
        pip.className = 'pink-progress-tick pink-progress-pip';
        pip.dataset.sector = String(i + 1);
        pip.dataset.dist = `${Math.round(cpZ - startZ)}m`;
        pip.style.left = `${pct.toFixed(2)}%`;
        pip.setAttribute('aria-hidden', 'true');
        if (anchor) trackEl.insertBefore(pip, anchor);
        else trackEl.appendChild(pip);
      }
    } else {
      const defaults = [
        { sector: '1', dist: '175m', pct: 25 },
        { sector: '2', dist: '350m', pct: 50 },
        { sector: '3', dist: '525m', pct: 75 },
      ];
      for (const item of defaults) {
        const pip = document.createElement('div');
        pip.className = 'pink-progress-tick pink-progress-pip';
        pip.dataset.sector = item.sector;
        pip.dataset.dist = item.dist;
        pip.style.left = `${item.pct}%`;
        pip.setAttribute('aria-hidden', 'true');
        if (anchor) trackEl.insertBefore(pip, anchor);
        else trackEl.appendChild(pip);
      }
    }

    this.els.splitPips = Array.from(trackEl.querySelectorAll('.pink-progress-pip'));
  }

  setActiveTrack(trackConfig, pbSec) {
    const resolved = typeof trackConfig === 'string'
      ? (this._tracks.find((t) => t.id === trackConfig) || null)
      : (trackConfig && typeof trackConfig === 'object' ? trackConfig : null);

    if (!resolved) return;

    this._activeTrackConfig = resolved;
    if (resolved.id) {
      this._activeTrackId = String(resolved.id);
    }

    if (Number.isFinite(resolved.goldSec) && resolved.goldSec > 0) {
      this._goldThresholdSec = resolved.goldSec;
    }
    if (Number.isFinite(resolved.silverSec) && resolved.silverSec > 0) {
      this._silverThresholdSec = resolved.silverSec;
    }

    if (arguments.length >= 2) {
      const pbNum = Number(pbSec);
      this._bestTimeSec = Number.isFinite(pbNum) && pbNum > 0 ? pbNum : null;
    }

    this._syncTrackSelectorSelection();

    if (this.els.heroSubtitle && resolved.subtitle) {
      this.els.heroSubtitle.textContent = resolved.subtitle;
    }

    const trackName = typeof resolved.name === 'string' ? resolved.name.trim() : '';
    if (this.els.pauseTrackName) {
      this.els.pauseTrackName.textContent = trackName;
      this.els.pauseTrackName.classList.toggle('pink-hidden', !trackName);
    }
    if (this.els.finishTrackName) {
      this.els.finishTrackName.textContent = trackName;
      this.els.finishTrackName.classList.toggle('pink-hidden', !trackName);
    }

    this._renderCheckpointPips(resolved);
    this._renderStartGoal();
  }

  _renderStartGoal() {
    const el = this.els.startGoal;
    if (!el) return;
    const goldStr = formatGoalTime(this._goldThresholdSec);
    const silverStr = formatGoalTime(this._silverThresholdSec);
    const parts = [
      `<span class="pink-goal-item is-gold">ЗОЛОТО ${goldStr}</span>`,
      `<span class="pink-goal-sep" aria-hidden="true">·</span>`,
      `<span class="pink-goal-item is-silver">СЕРЕБРО ${silverStr}</span>`,
    ];
    if (Number.isFinite(this._bestTimeSec) && this._bestTimeSec > 0) {
      parts.push(`<span class="pink-goal-sep" aria-hidden="true">·</span>`);
      parts.push(`<span class="pink-goal-pb">РЕКОРД: ${formatGoalTime(this._bestTimeSec)}</span>`);
    }
    el.innerHTML = parts.join(' ');
  }

  setBestTime(sec) {
    const val = Number(sec);
    this._bestTimeSec = Number.isFinite(val) && val > 0 ? val : null;
    this._renderStartGoal();
  }

  showStartScreen() {
    this._isPaused = false;
    this.resetRun();
    this._applyDesktopTouchVisibility();
    this._renderStartGoal();
    if (this.els.pauseOverlay) this.els.pauseOverlay.classList.add('pink-hidden');
    if (this.els.startOverlay) this.els.startOverlay.classList.remove('pink-hidden');
    if (this.els.hud) this.els.hud.classList.add('pink-hidden');
    if (this.els.touchControls) this.els.touchControls.classList.add('pink-hidden');
    this.hideCrashOverlay();
    this.hideFinishScreen();
  }

  hideStartScreen() {
    this.closeControls();
    this.resetRun();
    if (this.els.startOverlay) this.els.startOverlay.classList.add('pink-hidden');
    if (this.els.hud) this.els.hud.classList.remove('pink-hidden');
    if (this.els.touchControls && !this._isPaused) {
      this.els.touchControls.classList.toggle('pink-hidden', !this._touchVisible);
    }
  }

  _renderFinishSectors(sectorSplits) {
    const container = this.els.finishSectors;
    if (!container) return;

    if (!Array.isArray(sectorSplits) || sectorSplits.length === 0) {
      container.innerHTML = '';
      container.classList.add('pink-hidden');
      return;
    }

    const html = [];
    for (let i = 0; i < sectorSplits.length; i++) {
      const item = sectorSplits[i];
      let timeSec = null;
      let deltaSec = null;
      let sectorNum = i + 1;

      if (typeof item === 'number' && Number.isFinite(item)) {
        timeSec = item;
      } else if (item && typeof item === 'object') {
        if (Number.isFinite(item.sector)) sectorNum = Math.max(1, Math.round(item.sector));
        else if (Number.isFinite(item.sectorIndex)) sectorNum = Math.max(1, Math.round(item.sectorIndex) + 1);
        if (typeof item.timeSec === 'number' && Number.isFinite(item.timeSec)) timeSec = item.timeSec;
        if (typeof item.deltaSec === 'number' && Number.isFinite(item.deltaSec)) deltaSec = item.deltaSec;
      }

      const timeStr = timeSec !== null ? `${timeSec.toFixed(2)} с` : '--';
      let deltaHtml = '';
      if (deltaSec !== null) {
        const isFaster = deltaSec <= 0;
        const sign = deltaSec < 0 ? '-' : '+';
        const deltaClass = isFaster ? 'is-faster' : 'is-slower';
        deltaHtml = `<span class="pink-sector-delta ${deltaClass}">${sign}${Math.abs(deltaSec).toFixed(2)} с</span>`;
      }

      html.push(
        `<div class="pink-sector-chip">` +
          `<span class="pink-sector-label">С${sectorNum}</span>` +
          `<span class="pink-sector-time">${timeStr}</span>` +
          deltaHtml +
        `</div>`
      );
    }

    container.innerHTML = html.join('');
    container.classList.remove('pink-hidden');
  }

  _renderFinishMedalLadder(medalTier, medalsObj) {
    const container = this.els.medalLadder;
    if (!container) return;

    const currentRank = MEDAL_RANKS[_normalizeMedalTier(medalTier)] ?? 0;
    const nextRank = currentRank < 4 ? currentRank + 1 : -1;

    const html = MEDAL_ORDER.map((tier) => {
      const rank = MEDAL_RANKS[tier];
      const isEarned = currentRank >= rank;
      const isCurrent = currentRank === rank;
      const isNext = nextRank === rank;
      const targetSec = Number(medalsObj?.[tier]);
      const timeText = Number.isFinite(targetSec) && targetSec > 0 ? formatTime(targetSec) : '--:--.--';

      const classes = ['pink-medal-step', `tier-${tier}`];
      if (isEarned) classes.push('is-earned');
      if (isCurrent) classes.push('is-current');
      if (isNext) classes.push('is-next');

      return (
        `<div class="${classes.join(' ')}">` +
          `<div class="pink-medal-step-icon" aria-hidden="true">${_renderMedalSvg(isEarned ? tier : 'none', 18)}</div>` +
          `<div class="pink-medal-step-label">${MEDAL_SHORT_LABELS[tier]}</div>` +
          `<div class="pink-medal-step-time">${timeText}</div>` +
        `</div>`
      );
    }).join('');

    container.innerHTML = html;
  }

  _renderFinishSplitGrid(splits, splitDeltas, sectorSplits) {
    const container = this.els.finishSplits;
    if (!container) return;

    const items = [];
    if (Array.isArray(splits) && splits.length > 0) {
      const count = Math.min(5, splits.length);
      for (let i = 0; i < count; i++) {
        const tRaw = Number(splits[i]);
        const dRaw = Array.isArray(splitDeltas) ? Number(splitDeltas[i]) : NaN;
        items.push({
          label: `С${i + 1}`,
          timeSec: Number.isFinite(tRaw) && tRaw >= 0 ? tRaw : null,
          deltaSec: Number.isFinite(dRaw) ? dRaw : null,
        });
      }
    } else if (Array.isArray(sectorSplits) && sectorSplits.length > 0) {
      const count = Math.min(5, sectorSplits.length);
      for (let i = 0; i < count; i++) {
        const row = sectorSplits[i];
        if (typeof row === 'number' && Number.isFinite(row)) {
          items.push({ label: `С${i + 1}`, timeSec: row, deltaSec: null });
        } else if (row && typeof row === 'object') {
          const secNum = Number.isFinite(row.sector)
            ? Math.max(1, Math.round(row.sector))
            : (Number.isFinite(row.sectorIndex) ? Math.max(1, Math.round(row.sectorIndex) + 1) : i + 1);
          const tRaw = Number(row.timeSec);
          const dRaw = Number(row.deltaSec);
          items.push({
            label: `С${secNum}`,
            timeSec: Number.isFinite(tRaw) && tRaw >= 0 ? tRaw : null,
            deltaSec: Number.isFinite(dRaw) ? dRaw : null,
          });
        }
      }
    }

    if (items.length === 0) {
      container.innerHTML = '';
      container.classList.add('pink-hidden');
      return;
    }

    const html = items.map((item) => {
      let stateCls = 'is-even';
      let deltaText = '--';
      if (item.deltaSec !== null) {
        const abs = Math.abs(item.deltaSec);
        if (abs <= 0.005) {
          stateCls = 'is-even';
          deltaText = '0.00';
        } else if (item.deltaSec < 0) {
          stateCls = 'is-ahead';
          deltaText = `-${abs.toFixed(2)}`;
        } else {
          stateCls = 'is-behind';
          deltaText = `+${abs.toFixed(2)}`;
        }
      }
      const timeText = item.timeSec !== null ? formatTime(item.timeSec) : '--:--.--';
      return (
        `<div class="pink-split-cell ${stateCls}">` +
          `<span class="pink-split-cell-label">${escapeHtml(item.label)}</span>` +
          `<span class="pink-split-cell-delta">${escapeHtml(deltaText)}</span>` +
          `<span class="pink-split-cell-time">${escapeHtml(timeText)}</span>` +
        `</div>`
      );
    }).join('');

    container.innerHTML = html;
    container.classList.remove('pink-hidden');
  }

  showFinish(data) {
    return this.showFinishScreen(data);
  }

  showFinishOverlay(payload) {
    return this.showFinishScreen(payload);
  }

  showFinishScreen(state) {
    const s = state && typeof state === 'object' ? state : {};
    const e = this.els;

    if (this._photoModeActive) {
      this.setPhotoModeActive(false);
    }
    this.hidePauseScreen();
    this.hideCrashOverlay();
    this._hideSplitBanner();

    const finalTime = Number(s.finishTimeSec ?? s.elapsedSec ?? s.time ?? s.finalTime ?? s.elapsedTime ?? 0);
    const topSpeed = Number(s.topSpeedKmh ?? s.topSpeed ?? s.maxSpeed ?? 0);
    const airtime = Number(s.totalAirtimeSec ?? s.totalAirtime ?? s.airtime ?? 0);
    const flowScore = Number(s.flowScore);
    const showFlow = Number.isFinite(flowScore) && flowScore > 0;
    const isCleanRun = s.hadCrash === false;

    const goldSec = Number(s.medals?.gold ?? this._goldThresholdSec);
    const silverSec = Number(s.medals?.silver ?? this._silverThresholdSec);
    const bronzeSec = Number(s.medals?.bronze ?? (silverSec * 1.18));
    const authorSec = Number(s.medals?.author ?? (goldSec * 0.90));
    const medalsObj = {
      author: Number.isFinite(authorSec) && authorSec > 0 ? authorSec : goldSec * 0.9,
      gold: Number.isFinite(goldSec) && goldSec > 0 ? goldSec : DEFAULT_GOLD_THRESHOLD_SEC,
      silver: Number.isFinite(silverSec) && silverSec > 0 ? silverSec : DEFAULT_SILVER_THRESHOLD_SEC,
      bronze: Number.isFinite(bronzeSec) && bronzeSec > 0 ? bronzeSec : DEFAULT_SILVER_THRESHOLD_SEC * 1.18,
    };

    let medalTier = _normalizeMedalTier(s.medalTier);
    if (medalTier === 'none' && !s.medalTier && finalTime > 0) {
      if (finalTime <= medalsObj.author) medalTier = 'author';
      else if (finalTime <= medalsObj.gold) medalTier = 'gold';
      else if (finalTime <= medalsObj.silver) medalTier = 'silver';
      else if (finalTime <= medalsObj.bronze) medalTier = 'bronze';
    }

    const isNewMedal = Boolean(s.isNewMedal);
    const fmtGap = (sec) => {
      const g = Math.max(0, sec);
      return g >= 60 ? formatGoalTime(g) : `${g.toFixed(2)} с`;
    };

    let heroSub = '';
    let nextMedalText = '';
    let isGoldCleared = medalTier === 'gold' || medalTier === 'author';
    if (medalTier === 'author') {
      heroSub = 'Абсолютный рекорд трассы!';
      nextMedalText = `АВТОР ВЗЯТ · ${fmtGap(medalsObj.author - finalTime)} запаса`;
    } else if (s.nextTarget && Number.isFinite(Number(s.nextTarget.targetSec)) && finalTime > 0) {
      const ntTier = _normalizeMedalTier(s.nextTarget.tier);
      const ntGenitive = { author: 'АВТОРА', gold: 'ЗОЛОТА', silver: 'СЕРЕБРА', bronze: 'БРОНЗЫ' }[_normalizeMedalTier(s.nextTarget.tier)];
      const ntLabel = ntGenitive || s.nextTarget.label || 'МЕДАЛИ';
      const diff = Math.max(0, finalTime - Number(s.nextTarget.targetSec));
      heroSub = `-${fmtGap(diff)} до ${ntLabel}`;
      nextMedalText = `до ${ntLabel}: -${fmtGap(diff)}`;
    } else if (finalTime > 0) {
      if (medalTier === 'gold') {
        const diff = Math.max(0, finalTime - medalsObj.author);
        heroSub = `-${fmtGap(diff)} до АВТОРА`;
        nextMedalText = `ЗОЛОТО ВЗЯТО · -${fmtGap(diff)} до АВТОРА`;
      } else if (medalTier === 'silver') {
        const diff = Math.max(0, finalTime - medalsObj.gold);
        heroSub = `-${fmtGap(diff)} до ЗОЛОТА`;
        nextMedalText = `до ЗОЛОТА: -${fmtGap(diff)}`;
      } else {
        const diff = Math.max(0, finalTime - medalsObj.silver);
        heroSub = `-${fmtGap(diff)} до СЕРЕБРА`;
        nextMedalText = `до СЕРЕБРА: -${fmtGap(diff)}`;
      }
    }

    const prevPbSec = Number(s.prevPbSec ?? s.pbSec ?? s.bestTimeSec ?? s.personalBestSec);
    const hasPriorPb = Number.isFinite(prevPbSec) && prevPbSec > 0;
    const beatPriorPb = hasPriorPb && finalTime > 0 && finalTime < prevPbSec;
    const isNewPB = Boolean(
      beatPriorPb || (!hasPriorPb && (s.isNewPB || s.isPB || s.newPB))
    );

    if (isNewPB && finalTime > 0) {
      this.setBestTime(finalTime);
    } else if (hasPriorPb && this._bestTimeSec === null) {
      this.setBestTime(prevPbSec);
    }

    // 1. Hero medal ceremony (#pink-finish-medal-hero)
    if (e.finishMedalHero) {
      e.finishMedalHero.className = `pink-finish-medal-hero tier-${medalTier}${isNewMedal ? ' is-new-unlock' : ''}`;
    }
    if (e.medalEmblemSvg) {
      e.medalEmblemSvg.innerHTML = _renderMedalSvg(medalTier, 64);
    }
    if (e.medalNewBadge) {
      e.medalNewBadge.classList.toggle('pink-hidden', !isNewMedal);
    }
    if (e.medalHeroTitle) {
      e.medalHeroTitle.textContent = MEDAL_HERO_TITLES[medalTier] || 'ФИНИШ';
    }
    if (e.medalHeroSub) {
      e.medalHeroSub.textContent = heroSub;
    }

    // 2. Medal Ladder (#pink-medal-ladder)
    this._renderFinishMedalLadder(medalTier, medalsObj);

    // 3. Legacy badge kept synced (hidden by default via class in favor of hero)
    if (e.finishMedal) {
      const legacyClass = medalTier === 'author' ? 'is-gold' : (medalTier === 'none' ? 'is-bronze' : `is-${medalTier}`);
      e.finishMedal.className = `pink-medal-badge ${legacyClass} pink-hidden`;
      const span = e.finishMedal.querySelector('span') || e.finishMedal;
      span.textContent = MEDAL_SHORT_LABELS[medalTier] || 'ФИНИШ';
    }
    if (e.finishPb) {
      if (isNewPB && beatPriorPb) {
        const delta = finalTime - prevPbSec;
        e.finishPb.textContent = `НОВЫЙ РЕКОРД ${delta.toFixed(2)} с`;
      } else {
        e.finishPb.textContent = 'НОВЫЙ РЕКОРД';
      }
      e.finishPb.classList.toggle('pink-hidden', !isNewPB);
    }
    if (e.finishClean) {
      e.finishClean.classList.toggle('pink-hidden', !isCleanRun);
    }
    if (e.finishTime) e.finishTime.textContent = formatTime(finalTime);
    if (e.finishNextMedal) {
      e.finishNextMedal.textContent = nextMedalText;
      e.finishNextMedal.classList.toggle('is-gold-cleared', isGoldCleared);
    }
    if (e.finishGhostLabel) {
      const refTextRaw = typeof s.refLabel === 'string' && s.refLabel.trim()
        ? s.refLabel.trim()
        : (typeof s.ghostLabel === 'string' ? s.ghostLabel.trim() : '');
      const refText = refTextRaw.replace(/\bVS\b/gi, 'ПРОТИВ');
      e.finishGhostLabel.textContent = refText ? `ПРИЗРАК: ${refText}` : '';
      e.finishGhostLabel.classList.toggle('pink-hidden', !refText);
    }
    if (e.finishTopSpeed) e.finishTopSpeed.textContent = `${Math.max(0, Math.round(topSpeed))} км/ч`;
    if (e.finishAirtime) e.finishAirtime.textContent = `${Math.max(0, airtime).toFixed(2)} с`;
    if (e.finishFlowBox) e.finishFlowBox.classList.toggle('pink-hidden', !showFlow);
    if (e.finishFlow && showFlow) e.finishFlow.textContent = String(Math.round(flowScore));

    // 4. Sector Breakdown (#pink-finish-splits replaces legacy #pink-finish-sectors visually)
    this._renderFinishSplitGrid(s.splits, s.splitDeltas, s.sectorSplits);
    if (e.finishSectors) {
      e.finishSectors.classList.add('pink-hidden');
    }

    // 5. Telemetry Breakdown (#pink-finish-telemetry)
    if (e.finishTelemetry) {
      const analytics = s.analytics && typeof s.analytics === 'object' ? s.analytics : null;
      const hasAnalytics = Boolean(
        analytics && (
          (Array.isArray(analytics.speedProfile) && analytics.speedProfile.length > 0) ||
          (Array.isArray(analytics.sectorTimes) && analytics.sectorTimes.length > 0) ||
          Number.isFinite(Number(analytics.maxSpeedKmh)) ||
          Number.isFinite(Number(analytics.avgSpeedKmh))
        )
      );
      if (hasAnalytics) {
        const trackId = String(s.trackId || this._activeTrackId || 'default');
        const prevPbTelemetry = loadBestRunTelemetry(trackId);
        const isBestRun = Boolean(isNewPB || s.isNewBest);
        e.finishTelemetry.innerHTML = renderFinishTelemetryHTML({
          trackId,
          finishTimeSec: finalTime,
          analytics,
          pbTelemetry: prevPbTelemetry,
          isNewBest: isBestRun,
        });
        e.finishTelemetry.classList.remove('pink-hidden');
        if ((isBestRun || !prevPbTelemetry) && finalTime > 0) {
          saveBestRunTelemetry(trackId, finalTime, analytics);
        }
      } else {
        e.finishTelemetry.innerHTML = '';
        e.finishTelemetry.classList.add('pink-hidden');
      }
    }

    if (e.finishOverlay) e.finishOverlay.classList.remove('pink-hidden');
    if (e.touchControls) e.touchControls.classList.add('pink-hidden');
  }

  hideFinishScreen() {
    if (this.els.finishOverlay) this.els.finishOverlay.classList.add('pink-hidden');
    if (
      this.els.hud &&
      !this.els.hud.classList.contains('pink-hidden') &&
      !this._isPaused &&
      this.els.touchControls
    ) {
      this.els.touchControls.classList.toggle('pink-hidden', !this._touchVisible);
    }
  }

  setTVReplayMode(active) {
    if (active) {
      this.closeControls?.();
      this.closeSettings?.();
      if (this.els.startOverlay) {
        this.els.startOverlay.classList.add('pink-hidden');
        this.els.startOverlay.style.display = 'none';
      }
      if (this.els.hud) {
        this.els.hud.classList.add('pink-hidden');
        this.els.hud.style.display = 'none';
      }
      if (this.els.finishOverlay) this.els.finishOverlay.classList.add('pink-hidden');
      if (this.els.touchControls) {
        this.els.touchControls.classList.add('pink-hidden');
        this.els.touchControls.style.display = 'none';
      }
    } else {
      if (this.els.startOverlay) this.els.startOverlay.style.display = '';
      if (this.els.hud) this.els.hud.style.display = '';
      if (this.els.touchControls) this.els.touchControls.style.display = '';
      if (this.els.finishOverlay) this.els.finishOverlay.classList.remove('pink-hidden');
    }
  }

  setOnTVReplay(fn) {
    if (!this.callbacks || typeof this.callbacks !== 'object') {
      this.callbacks = {};
    }
    this.callbacks.onTVReplay = typeof fn === 'function' ? fn : null;
  }

  setFinishOverlayVisible(visible) {
    const show = Boolean(visible);
    if (this.els.finishOverlay) {
      this.els.finishOverlay.classList.toggle('pink-hidden', !show);
    }
    if (show && this.els.touchControls) {
      this.els.touchControls.classList.add('pink-hidden');
    }
  }

  _localizeCrashReason(raw) {
    const text = String(raw || '').trim();
    if (!text) return 'ПАДЕНИЕ';
    const upper = text.toUpperCase();
    if (/ВЫЛЕТ|OTB|OVER[\s_-]*THE[\s_-]*BARS|FRONT[\s_-]*FLIP/.test(upper)) {
      return 'ВЫЛЕТ ЧЕРЕЗ РУЛЬ';
    }
    if (/ПРЕПЯТСТВ|OBSTACLE|TREE|ROCK|IMPACT|WALL|ДЕРЕВ|КАМЕН/.test(upper)) {
      return 'УДАР О ПРЕПЯТСТВИЕ';
    }
    if (/ЗАНОС|СРЫВ|WASHOUT|DRIFT|SLIDE|WHIP/.test(upper)) {
      return 'СРЫВ В ЗАНОСЕ';
    }
    if (/ПЕРЕВОРОТ|LOOP(?:ED)?[\s_-]*OUT|BACK[\s_-]*FLIP|ROLL/.test(upper)) {
      return 'ПЕРЕВОРОТ';
    }
    return upper;
  }

  showCrashOverlay({ reason = 'ПАДЕНИЕ', flightDistanceM = 0, remainingSec = 3.0 } = {}) {
    this._clearAllInputs();
    this.closeSettings();
    this.hidePauseScreen();
    if (this._calloutTimer) {
      clearTimeout(this._calloutTimer);
      this._calloutTimer = null;
    }
    if (this._calloutRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._calloutRafId);
      this._calloutRafId = 0;
    }
    if (this.els.calloutPill) {
      this.els.calloutPill.classList.remove('is-visible', 'is-emerald', 'is-amber', 'is-rose');
      this.els.calloutPill.textContent = '';
    }
    this._lastCalloutText = '';
    this._lastCalloutToken = undefined;
    this._calloutActive = false;
    this._hideSplitBanner();
    this._resetAirGauge();
    const wasVisible = this._crashVisible;
    this._crashVisible = true;
    if (!wasVisible) {
      this._emitUiSound('crash');
    }
    if (this.els.hud) {
      this.els.hud.classList.add('is-crashed');
    }
    this.updateCrashOverlay({ reason, flightDistanceM, remainingSec });
    if (this.els.crashOverlay) {
      this.els.crashOverlay.classList.remove('pink-hidden');
    }
    if (this.els.touchControls) {
      this.els.touchControls.classList.add('pink-hidden');
    }
  }

  updateCrashOverlay({ reason, flightDistanceM, remainingSec } = {}) {
    const e = this.els;
    if (reason !== undefined && reason !== null && e.crashReason) {
      const reasonText = this._localizeCrashReason(reason);
      if (this._lastCrashReasonText !== reasonText) {
        this._lastCrashReasonText = reasonText;
        e.crashReason.textContent = reasonText;
      }
    }
    if (flightDistanceM !== undefined && flightDistanceM !== null && e.crashDistance) {
      const dist = Number.isFinite(Number(flightDistanceM)) ? Math.max(0, Number(flightDistanceM)) : 0;
      const distText = `ПОЛЁТ: ${dist.toFixed(1)} м`;
      if (this._lastCrashDistText !== distText) {
        this._lastCrashDistText = distText;
        e.crashDistance.textContent = distText;
      }
    }
    if (remainingSec !== undefined && remainingSec !== null && e.crashCountdown) {
      const rem = Number.isFinite(Number(remainingSec)) ? Math.max(0, Number(remainingSec)) : 0;
      const secsInt = Math.min(3, Math.max(1, Math.ceil(rem)));
      const cdText = `Рестарт с начала трассы через ${secsInt} с...`;
      if (this._lastCrashCountdownText !== cdText) {
        this._lastCrashCountdownText = cdText;
        e.crashCountdown.textContent = cdText;
      }
    }
  }

  hideCrashOverlay() {
    const wasVisible = this._crashVisible;
    this._crashVisible = false;
    this._lastCrashReasonText = '';
    this._lastCrashDistText = '';
    this._lastCrashCountdownText = '';
    if (this.els.hud) {
      this.els.hud.classList.remove('is-crashed');
    }
    if (this.els.crashOverlay) {
      this.els.crashOverlay.classList.add('pink-hidden');
    }
    if (wasVisible && this.els.touchControls && this._isRidingVisible() && !this._isPaused) {
      this.els.touchControls.classList.toggle('pink-hidden', !this._touchVisible);
    }
  }

  setCameraModeLabel(mode, opts = {}) {
    const raw = String(mode || 'fpv');
    const lower = raw.toLowerCase();
    const isFpv = lower.includes('fpv') || lower.includes('first') || lower === '1';
    const normalizedMode = isFpv ? 'fpv' : 'chase';

    if (this._lastCameraModeLabel === normalizedMode) {
      return;
    }

    this._lastCameraModeLabel = normalizedMode;
    this._cameraMode = raw;

    // Keep persisted/modal camera mode in sync only when camera mode actually changes
    if (this._settings && this._settings.cameraMode !== normalizedMode) {
      this._settings = { ...this._settings, cameraMode: normalizedMode };
      if (opts.persist !== false) {
        saveSettings(this._settings);
      }
      if (this.els.settingsModal) {
        const group = this.els.settingsModal.querySelector('.pink-seg-group[data-setting="cameraMode"]');
        if (group) {
          group.querySelectorAll('.pink-seg-btn').forEach((btn) => {
            btn.classList.toggle('is-active', btn.dataset.value === normalizedMode);
          });
        }
      }
    }

    if (this.els.cameraLabel) {
      this.els.cameraLabel.textContent = isFpv ? 'ВИД 1' : 'ВИД 3';
    }
    if (this.els.cameraShort) {
      this.els.cameraShort.textContent = isFpv ? '1' : '3';
    }
    if (this.els.hud) {
      this.els.hud.classList.toggle('is-fpv', isFpv);
    }
  }

  setMuted(muted) {
    this._isMuted = Boolean(muted);
    if (this.els.audioLabel) {
      this.els.audioLabel.innerHTML = this._isMuted ? AUDIO_OFF_SVG : AUDIO_ON_SVG;
    }
    if (this.els.btnAudio) {
      this.els.btnAudio.classList.remove('is-active');
      this.els.btnAudio.classList.toggle('is-muted', this._isMuted);
    }
  }

  setTouchVisible(visible) {
    this._touchVisible = Boolean(visible);
    if (this.els.btnTouch) {
      this.els.btnTouch.classList.toggle('is-active', this._touchVisible);
    }
    if (this.els.hud) {
      this.els.hud.classList.toggle('has-touch', this._touchVisible);
    }
    if (this.els.wobbleText) {
      const wobbleText = this._touchVisible ? 'ВОБЛИНГ // ПРИЖМИ (PUMP)' : 'ВОБЛИНГ // ПРИЖМИ (C)';
      this._lastWobbleText = wobbleText;
      this.els.wobbleText.textContent = wobbleText;
    }
    if (this.els.touchControls) {
      const riding = this._isRidingVisible() && !this._isPaused;
      this.els.touchControls.classList.toggle('pink-hidden', !(this._touchVisible && riding));
    }
  }

  // --------------------------------------------------------------------------
  // Settings Modal & FPS Badge API
  // --------------------------------------------------------------------------

  _bindSettingsEvents() {
    const e = this.els;
    const modal = e.settingsModal;
    if (!modal) return;

    // Close / backdrop click
    this._addListener(e.settingsCloseX, 'click', () => {
      this._emitUiSound('back');
      this.closeSettings();
    });
    this._addListener(e.settingsDoneBtn, 'click', () => {
      this._emitUiSound('confirm');
      this.closeSettings();
    });
    this._addListener(modal, 'click', (ev) => {
      if (ev.target === modal) {
        this._emitUiSound('back');
        this.closeSettings();
      }
    });

    // Reset defaults
    this._addListener(e.settingsResetBtn, 'click', () => {
      this._emitUiSound('toggle');
      this._settings = getDefaultSettings();
      saveSettings(this._settings);
      this._applyAllSettingsLocally();
      this._syncSettingsUI();
      this._emitSettingsChange();
    });

    // Tab switching
    const tabs = modal.querySelectorAll('.pink-settings-tab');
    const panels = modal.querySelectorAll('.pink-settings-panel');
    tabs.forEach((tab) => {
      this._addListener(tab, 'click', () => {
        const target = tab.dataset.tab || 'graphics';
        if (this._settingsTab !== target) {
          this._emitUiSound('click');
        }
        this._settingsTab = target;
        tabs.forEach((t) => {
          const active = t.dataset.tab === target;
          t.classList.toggle('is-active', active);
          t.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        panels.forEach((p) => {
          p.classList.toggle('pink-hidden', p.dataset.panel !== target);
        });
      });
    });

    // Segmented button groups (quality, cameraMode, touchMode)
    const segGroups = modal.querySelectorAll('.pink-seg-group');
    segGroups.forEach((group) => {
      const key = group.dataset.setting;
      if (!key) return;
      group.querySelectorAll('.pink-seg-btn').forEach((btn) => {
        this._addListener(btn, 'click', () => {
          if (this._settings[key] !== btn.dataset.value) {
            this._emitUiSound('toggle');
          }
          this._updateSetting(key, btn.dataset.value);
        });
      });
    });

    // Toggle switches
    const bindToggle = (el, key) => {
      if (!el) return;
      this._addListener(el, 'click', () => {
        if (!el.disabled) {
          this._emitUiSound('toggle');
        }
        this._updateSetting(key, !this._settings[key]);
      });
    };
    bindToggle(e.setShadows, 'shadows');
    bindToggle(e.setPostProcess, 'postProcess');
    bindToggle(e.setShowFps, 'showFps');
    bindToggle(e.setGhost, 'ghostEnabled');
    bindToggle(e.setAutoGas, 'autoGas');

    // Sliders
    const bindSlider = (el, valEl, key, suffix) => {
      if (!el) return;
      this._addListener(el, 'input', () => {
        const num = Number(el.value);
        if (valEl) valEl.textContent = `${Math.round(num)}${suffix}`;
        this._setSliderFill(el, num);
        this._updateSetting(key, num);
      });
    };
    bindSlider(e.setFov, e.setFovVal, 'fov', '°');
    bindSlider(e.setMasterVol, e.setMasterVolVal, 'masterVolume', '%');
    bindSlider(e.setNatureVol, e.setNatureVolVal, 'natureVolume', '%');
    bindSlider(e.setBikeVol, e.setBikeVolVal, 'bikeVolume', '%');
    bindSlider(e.setSteerSens, e.setSteerSensVal, 'steerSensitivity', '%');
  }

  _updateSetting(key, value) {
    if (!(key in DEFAULT_SETTINGS)) return;
    if (this._settings.quality === 'low' && (key === 'shadows' || key === 'postProcess')) {
      this._syncSettingsUI();
      return;
    }
    const draft = { ...this._settings, [key]: value };
    if (key === 'shadows') {
      this._preLowShadows = Boolean(value);
    } else if (key === 'quality') {
      if (value === 'ultra') {
        draft.shadows = true;
        draft.postProcess = true;
      } else if (value === 'high') {
        draft.shadows = this._preLowShadows ?? true;
        draft.postProcess = true;
      } else if (value === 'medium') {
        draft.shadows = this._preLowShadows ?? true;
        draft.postProcess = true;
      } else if (value === 'low') {
        if (this._settings.quality !== 'low') {
          this._preLowShadows = Boolean(this._settings.shadows);
        }
        draft.shadows = false;
        draft.postProcess = false;
      }
    }
    const next = sanitizeSettings(draft);
    this._settings = next;
    saveSettings(this._settings);

    if (key === 'autoGas') {
      this._autoGas = Boolean(this._settings.autoGas);
      this._syncAutoGasUI();
    } else if (key === 'touchMode') {
      this._touchMode = this._settings.touchMode;
      const show =
        this._touchMode === 'show'
          ? true
          : this._touchMode === 'hide'
            ? false
            : this._isTouchDevice;
      this.setTouchVisible(show);
      this._applyDesktopTouchVisibility();
      this._updateTouchPrefLabel();
    } else if (key === 'cameraMode') {
      this.setCameraModeLabel(this._settings.cameraMode);
    } else if (key === 'showFps') {
      this._applyFpsVisibility();
    }

    this._syncSettingsUI();
    this._emitSettingsChange();
  }

  _applyAllSettingsLocally() {
    this._autoGas = Boolean(this._settings.autoGas);
    this._syncAutoGasUI();

    this._touchMode = this._settings.touchMode;
    const showTouch =
      this._touchMode === 'show'
        ? true
        : this._touchMode === 'hide'
          ? false
          : this._isTouchDevice;
    this.setTouchVisible(showTouch);
    this._applyDesktopTouchVisibility();
    this._updateTouchPrefLabel();

    this.setCameraModeLabel(this._settings.cameraMode);
    this._applyFpsVisibility();
  }

  applySettings(partial) {
    if (!partial || typeof partial !== 'object') return;
    this._settings = sanitizeSettings({ ...this._settings, ...partial });
    saveSettings(this._settings);
    this._applyAllSettingsLocally();
    this._syncSettingsUI();
    this._emitSettingsChange();
  }

  _emitSettingsChange() {
    if (typeof this.callbacks.onSettingsChange === 'function') {
      this.callbacks.onSettingsChange(this.getSettings());
    }
  }

  _syncSettingsUI() {
    const e = this.els;
    const s = this._settings;
    if (!e.settingsModal) return;

    // Segmented controls
    e.settingsModal.querySelectorAll('.pink-seg-group').forEach((group) => {
      const key = group.dataset.setting;
      const current = String(s[key] ?? '');
      group.querySelectorAll('.pink-seg-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.value === current);
      });
    });

    // Toggles
    const syncToggle = (el, on, disabled = false) => {
      if (!el) return;
      el.classList.toggle('is-on', Boolean(on));
      el.classList.toggle('is-disabled', Boolean(disabled));
      el.disabled = Boolean(disabled);
      el.setAttribute('aria-checked', on ? 'true' : 'false');
      el.setAttribute('aria-disabled', disabled ? 'true' : 'false');
    };
    const isLowQuality = s.quality === 'low';
    const effectiveShadows = isLowQuality ? false : Boolean(s.shadows);
    const effectivePostProcess = isLowQuality ? false : Boolean(s.postProcess);
    syncToggle(e.setShadows, effectiveShadows, isLowQuality);
    if (e.setShadowsDesc) {
      e.setShadowsDesc.textContent = isLowQuality
        ? 'Динамические тени: Выкл (недоступно на низком качестве)'
        : 'Динамические тени от солнца';
    }
    syncToggle(e.setPostProcess, effectivePostProcess, isLowQuality);
    if (e.setPostProcessDesc) {
      e.setPostProcessDesc.textContent = isLowQuality
        ? 'Недоступно на низком качестве'
        : (s.quality === 'medium'
          ? 'Лёгкий Bloom и цветокоррекция (без GTAO)'
          : 'Свечение, GTAO и тональная коррекция');
    }
    syncToggle(e.setShowFps, s.showFps);
    syncToggle(e.setGhost, s.ghostEnabled);
    syncToggle(e.setAutoGas, s.autoGas);

    // Sliders
    const syncSlider = (el, valEl, v, suffix) => {
      if (el) {
        el.value = String(v);
        this._setSliderFill(el, v);
      }
      if (valEl) valEl.textContent = `${Math.round(v)}${suffix}`;
    };
    syncSlider(e.setFov, e.setFovVal, s.fov, '°');
    syncSlider(e.setMasterVol, e.setMasterVolVal, s.masterVolume, '%');
    syncSlider(e.setNatureVol, e.setNatureVolVal, s.natureVolume, '%');
    syncSlider(e.setBikeVol, e.setBikeVolVal, s.bikeVolume, '%');
    syncSlider(e.setSteerSens, e.setSteerSensVal, s.steerSensitivity, '%');
  }

  _setSliderFill(el, value) {
    if (!el || !el.style) return;
    const min = Number(el.min);
    const max = Number(el.max);
    const v = Number(value);
    const pct =
      Number.isFinite(min) && Number.isFinite(max) && max > min && Number.isFinite(v)
        ? clamp(((v - min) / (max - min)) * 100, 0, 100)
        : 0;
    el.style.setProperty('--pct', `${pct.toFixed(1)}%`);
  }

  _applyFpsVisibility() {
    if (!this.els.fpsBadge) return;
    this.els.fpsBadge.classList.toggle('pink-hidden', !this._settings.showFps);
  }

  getSettings() {
    return { ...this._settings };
  }

  _getFocusableElements(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return [];
    const selector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
    return Array.from(container.querySelectorAll(selector)).filter((el) => {
      if (el.closest('.pink-hidden')) return false;
      const style = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
        ? window.getComputedStyle(el)
        : null;
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
      return true;
    });
  }

  _focusFirstInModal(modal) {
    const focusables = this._getFocusableElements(modal);
    if (focusables.length > 0 && typeof focusables[0].focus === 'function') {
      try {
        focusables[0].focus();
      } catch {
        // Ignore focus errors in detached environments
      }
    }
  }

  _restoreFocus(el) {
    if (!el || typeof el.focus !== 'function') return;
    if (typeof el.isConnected === 'boolean' && !el.isConnected) return;
    try {
      el.focus();
    } catch {
      // Ignore focus errors
    }
  }

  _trapModalFocus(ev, modal) {
    const focusables = this._getFocusableElements(modal);
    if (focusables.length === 0) {
      ev.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    if (!modal.contains(active)) {
      ev.preventDefault();
      (ev.shiftKey ? last : first).focus();
      return;
    }
    if (ev.shiftKey && active === first) {
      ev.preventDefault();
      last.focus();
    } else if (!ev.shiftKey && active === last) {
      ev.preventDefault();
      first.focus();
    }
  }

  openSettings(triggerEl = null) {
    const wasOpen = this._settingsOpen;
    this._settingsOpen = true;
    if (!wasOpen && typeof document !== 'undefined') {
      const active = document.activeElement;
      const fallback = triggerEl && typeof triggerEl.focus === 'function' ? triggerEl : null;
      this._settingsPrevFocus = active && active !== document.body ? active : (fallback || active || null);
    }
    this._syncSettingsUI();
    if (this.els.settingsModal) {
      this.els.settingsModal.classList.remove('pink-hidden');
      if (!wasOpen) {
        this._focusFirstInModal(this.els.settingsModal);
      }
    }
  }

  closeSettings() {
    const wasOpen = this._settingsOpen;
    this._settingsOpen = false;
    const modal = this.els.settingsModal;
    const activeBeforeHide = typeof document !== 'undefined' ? document.activeElement : null;
    if (modal) {
      modal.classList.add('pink-hidden');
    }
    if (wasOpen) {
      const prev = this._settingsPrevFocus;
      this._settingsPrevFocus = null;
      const canRestore = Boolean(
        prev &&
        typeof prev.focus === 'function' &&
        (typeof prev.isConnected !== 'boolean' || prev.isConnected) &&
        !(typeof prev.closest === 'function' && prev.closest('.pink-hidden'))
      );
      if (canRestore) {
        this._restoreFocus(prev);
      } else if (
        activeBeforeHide &&
        modal &&
        typeof modal.contains === 'function' &&
        modal.contains(activeBeforeHide) &&
        typeof activeBeforeHide.blur === 'function'
      ) {
        try {
          activeBeforeHide.blur();
        } catch {
          // Ignore blur errors
        }
      }
      if (
        typeof document !== 'undefined' &&
        modal &&
        typeof modal.contains === 'function' &&
        modal.contains(document.activeElement) &&
        typeof document.activeElement.blur === 'function'
      ) {
        try {
          document.activeElement.blur();
        } catch {
          // Ignore blur errors
        }
      }
    }
  }

  openControls(triggerEl = null) {
    const wasOpen = this._controlsOpen;
    this._controlsOpen = true;
    if (!wasOpen && typeof document !== 'undefined') {
      const active = document.activeElement;
      const fallback = triggerEl && typeof triggerEl.focus === 'function' ? triggerEl : null;
      this._controlsPrevFocus = active && active !== document.body ? active : (fallback || active || null);
    }
    if (this.els.controlsModal) {
      this.els.controlsModal.classList.remove('pink-hidden');
      if (!wasOpen) {
        this._focusFirstInModal(this.els.controlsModal);
      }
    }
  }

  closeControls() {
    const wasOpen = this._controlsOpen;
    this._controlsOpen = false;
    const modal = this.els.controlsModal;
    const activeBeforeHide = typeof document !== 'undefined' ? document.activeElement : null;
    if (modal) {
      modal.classList.add('pink-hidden');
    }
    if (wasOpen) {
      const prev = this._controlsPrevFocus;
      this._controlsPrevFocus = null;
      const canRestore = Boolean(
        prev &&
        typeof prev.focus === 'function' &&
        (typeof prev.isConnected !== 'boolean' || prev.isConnected) &&
        !(typeof prev.closest === 'function' && prev.closest('.pink-hidden'))
      );
      if (canRestore) {
        this._restoreFocus(prev);
      } else if (
        activeBeforeHide &&
        modal &&
        typeof modal.contains === 'function' &&
        modal.contains(activeBeforeHide) &&
        typeof activeBeforeHide.blur === 'function'
      ) {
        try {
          activeBeforeHide.blur();
        } catch {
          // Ignore blur errors
        }
      }
    }
  }

  setFps(fps) {
    const el = this.els.fpsBadge;
    if (!el || !this._settings.showFps) return;
    const val = Number.isFinite(fps) ? Math.max(0, Math.round(fps)) : 0;
    el.textContent = `${val} FPS`;
    el.classList.toggle('is-good', val >= 50);
    el.classList.toggle('is-warn', val >= 30 && val < 50);
    el.classList.toggle('is-low', val < 30);
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    if (this._calloutTimer) {
      clearTimeout(this._calloutTimer);
      this._calloutTimer = null;
    }
    if (this._splitTimer) {
      clearTimeout(this._splitTimer);
      this._splitTimer = null;
    }
    if (this._splitBannerTimer) {
      clearTimeout(this._splitBannerTimer);
      this._splitBannerTimer = null;
    }
    if (this._flowPulseTimer) {
      clearTimeout(this._flowPulseTimer);
      this._flowPulseTimer = null;
    }
    if (this._flowRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._flowRafId);
      this._flowRafId = 0;
    }
    if (this._splitRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._splitRafId);
      this._splitRafId = 0;
    }
    if (this._splitBannerRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._splitBannerRafId);
      this._splitBannerRafId = 0;
    }
    if (this._calloutRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._calloutRafId);
      this._calloutRafId = 0;
    }

    for (const item of this._boundListeners) {
      try {
        item.target.removeEventListener(item.type, item.handler, item.options);
      } catch {}
    }
    this._boundListeners = [];
    this._clearAllInputs();
  }
}
