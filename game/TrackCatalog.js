/**
 * TrackCatalog.js
 * Multi-track catalog for APEX DH-29 // ROSELINE STAGE v19.
 * Pure ES module with zero external dependencies.
 *
 * Exports:
 *   TRACK_CATALOG
 *   DEFAULT_TRACK_ID
 *   MEDAL_TIERS
 *   MEDAL_LABELS
 *   getTrackConfig(trackId)
 *   getTrackMedals(trackId)
 *   evaluateMedal(trackId, timeSec)
 *   getMedalRank(tier)
 *   getNextMedalTarget(trackId, bestTimeSec)
 *   getTargetSplitTimes(trackId, targetTotalSec)
 */

export const DEFAULT_TRACK_ID = 'roseline-classic';

export const MEDAL_TIERS = ['bronze', 'silver', 'gold', 'author'];

export const MEDAL_LABELS = {
  author: 'АВТОР',
  gold: 'ЗОЛОТО',
  silver: 'СЕРЕБРО',
  bronze: 'БРОНЗА',
};

export const TRACK_CATALOG = [
  {
    id: 'roseline-classic',
    name: 'ROSELINE STAGE',
    subtitle: 'Альпийский флоу и трамплины',
    difficulty: 'Средняя',
    difficultyLevel: 1,
    approxLengthKm: 2.18,
    approxDurationLabel: '2:06',
    dropM: 437,
    finishZ: 1860,
    startZ: 8,
    courseLength: 1900,
    terrainHalfWidth: 108,
    baseHalfWidth: 1.80,
    shoulderMargin: 0.58,
    startElevation: 465,
    avgSlope: 0.235,
    goldSec: 126.0,
    silverSec: 142.0,
    medals: {
      author: 116.0,
      gold: 126.0,
      silver: 142.0,
      bronze: 166.0,
    },
    checkpoints: [320, 630, 940, 1260, 1570],
    sectorNames: [
      'АЛЬПИЙСКИЙ СТАРТ',
      'АЛЬПИЙСКИЙ МОСТ',
      'ЛЕСНОЙ ДРОП',
      'КАМЕННЫЙ ВОЛЛРАЙД',
      'ФИНИШНЫЙ ПРОЛЁТ',
    ],
    sectorRatios: [0.168, 0.336, 0.503, 0.676, 0.843],
    spinePoints: [
      { z: -30, x: 0, bank: 0 },
      { z: 30, x: 0, bank: 0 },
      { z: 92, x: 20, bank: 0.24 },
      { z: 158, x: 14, bank: -0.10 },
      { z: 245, x: -32, bank: -0.42 },
      { z: 325, x: -56, bank: -0.50 },
      { z: 386, x: -22, bank: 0.04 },
      { z: 454, x: -20, bank: 0.02 },
      { z: 525, x: 42, bank: 0.48 },
      { z: 605, x: 60, bank: 0.52 },
      { z: 695, x: 32, bank: -0.12 },
      { z: 775, x: 4, bank: -0.08 },
      { z: 855, x: 2, bank: 0.0 },
      { z: 930, x: -52, bank: -0.50 },
      { z: 1012, x: -58, bank: -0.34 },
      { z: 1070, x: -16, bank: 0.0 },
      { z: 1130, x: -14, bank: 0.0 },
      { z: 1212, x: 50, bank: 0.50 },
      { z: 1288, x: 54, bank: 0.16 },
      { z: 1362, x: 30, bank: -0.06 },
      { z: 1468, x: -36, bank: -0.48 },
      { z: 1552, x: -62, bank: -0.54 },
      { z: 1638, x: -14, bank: 0.18 },
      { z: 1735, x: 14, bank: 0.06 },
      { z: 1830, x: 0, bank: 0 },
      { z: 1920, x: 0, bank: 0 },
    ],
    features: {
      pumpRollers: [46, 62, 78, 520, 538, 556, 1180, 1198, 1216],
      kickers: [
        { z: 145, signZ: 108, h: 1.55 },
        { z: 685, signZ: 646, h: 1.75 },
        { z: 1340, signZ: 1300, h: 1.80 },
        { z: 1710, signZ: 1672, h: 1.45 },
      ],
      rockGardens: [
        { z: 255, signZ: 210, halfLen: 11 },
        { z: 585, signZ: 542, halfLen: 10 },
        { z: 985, signZ: 938, halfLen: 13 },
        { z: 1495, signZ: 1449, halfLen: 12 },
      ],
      bridge: { z: 420, signZ: 373, zMin: 408, zMax: 432 },
      woodDrop: { z: 815, signZ: 775, zMin: 810, zMax: 822 },
      wallRide: { z: 1095, signZ: 1049, zMin: 1084, zMax: 1108 },
      splitZones: [
        {
          id: 'rc-early',
          zMin: 175,
          zMax: 230,
          aLineSide: 1,
          kind: 'gap_kicker',
          aLineWidth: 2.5,
          aLineRoughness: 0.72,
          aLineTimeGainSec: 1.4,
          aLineDropHeight: 0.38,
          bLineExtraWidth: 1.8,
          aLineHasRockStep: true,
        },
        {
          id: 'rc-mid',
          zMin: 720,
          zMax: 775,
          aLineSide: -1,
          kind: 'high_berm',
          aLineWidth: 2.4,
          aLineRoughness: 0.76,
          aLineTimeGainSec: 1.6,
          aLineDropHeight: 0.42,
          bLineExtraWidth: 1.7,
          aLineHasRockStep: true,
        },
        {
          id: 'rc-late',
          zMin: 1390,
          zMax: 1455,
          aLineSide: 1,
          kind: 'rock_chute',
          aLineWidth: 2.3,
          aLineRoughness: 0.80,
          aLineTimeGainSec: 1.8,
          aLineDropHeight: 0.46,
          bLineExtraWidth: 1.6,
          aLineHasRockStep: true,
        },
      ],
      wetRootZones: [
        { zStart: 300, zEnd: 332, angleRad: 0.28, density: 0.62, slipperiness: 0.66, label: 'Корневой вход' },
        { zStart: 880, zEnd: 922, angleRad: -0.34, density: 0.68, slipperiness: 0.72, label: 'Влажный ельник' },
        { zStart: 1580, zEnd: 1624, angleRad: 0.31, density: 0.70, slipperiness: 0.74, label: 'Нижние корни' },
      ],
      offCamberZones: [
        { zStart: 485, zEnd: 515, camberAngleRad: 0.12, side: 1, label: 'Правый косогор' },
        { zStart: 1020, zEnd: 1052, camberAngleRad: 0.14, side: -1, label: 'Левый офф-кембер' },
        { zStart: 1245, zEnd: 1280, camberAngleRad: 0.13, side: 1, label: 'Траверс склона' },
      ],
      splitZone: null,
      finishStepUp: 1765,
      finishArch: 1860,
    },
    atmosphere: {
      preset: 'golden-alpine',
      sunColor: 0xffd196,
      sunIntensity: 3.15,
      fogColor: 0xc9b8c8,
      fogDensity: 0.0020,
      skyTop: 0x5c7ca8,
      skyHorizon: 0xf0c2a8,
      accentHex: 0xff3d9a,
    },
    sceneryStyle: {
      treeDensity: 1.0,
      boulderDensity: 1.0,
      undergrowthDensity: 1.0,
    },
  },

  {
    id: 'serpent-pass',
    name: 'SERPENT PASS',
    subtitle: 'Горный серпантин и крутые повороты',
    difficulty: 'Высокая',
    difficultyLevel: 2,
    approxLengthKm: 2.48,
    approxDurationLabel: '2:22',
    dropM: 524,
    finishZ: 1840,
    startZ: 8,
    courseLength: 1880,
    terrainHalfWidth: 118,
    baseHalfWidth: 1.56,
    shoulderMargin: 0.50,
    startElevation: 575,
    avgSlope: 0.285,
    goldSec: 142.0,
    silverSec: 160.0,
    medals: {
      author: 132.0,
      gold: 142.0,
      silver: 160.0,
      bronze: 186.0,
    },
    checkpoints: [315, 620, 930, 1240, 1550],
    sectorNames: [
      'ВЕРХНИЙ СЕРПАНТИН',
      'ПЕРЕВАЛЬНЫЙ МОСТ',
      'КЕДРОВЫЙ ДРОП',
      'КОНТРУКЛОН И КАМНИ',
      'ФИНИШНЫЙ КАСКАД',
    ],
    sectorRatios: [0.168, 0.334, 0.503, 0.672, 0.842],
    spinePoints: [
      { z: -30, x: 0, bank: 0 },
      { z: 30, x: 0, bank: 0 },
      { z: 95, x: 24, bank: 0.32 },
      { z: 148, x: 70, bank: 0.56 },
      { z: 200, x: 54, bank: 0.06 },
      { z: 254, x: 34, bank: -0.04 },
      { z: 320, x: -52, bank: -0.54 },
      { z: 350, x: -68, bank: -0.56 },
      { z: 394, x: -24, bank: 0.0 },
      { z: 442, x: -22, bank: 0.0 },
      { z: 498, x: 50, bank: 0.52 },
      { z: 548, x: 74, bank: 0.58 },
      { z: 612, x: 22, bank: -0.24 },
      { z: 668, x: -68, bank: -0.56 },
      { z: 725, x: -60, bank: -0.24 },
      { z: 785, x: 26, bank: 0.40 },
      { z: 840, x: 36, bank: 0.0 },
      { z: 902, x: 32, bank: -0.02 },
      { z: 960, x: 0, bank: -0.06 },
      { z: 1022, x: -32, bank: -0.08 },
      { z: 1084, x: -42, bank: 0.0 },
      { z: 1146, x: -40, bank: 0.0 },
      { z: 1205, x: 54, bank: 0.54 },
      { z: 1265, x: 72, bank: 0.58 },
      { z: 1328, x: 10, bank: -0.26 },
      { z: 1388, x: -72, bank: -0.58 },
      { z: 1450, x: -46, bank: 0.14 },
      { z: 1525, x: 32, bank: 0.48 },
      { z: 1595, x: 52, bank: 0.10 },
      { z: 1715, x: 8, bank: -0.06 },
      { z: 1810, x: 0, bank: 0 },
      { z: 1900, x: 0, bank: 0 },
    ],
    features: {
      pumpRollers: [52, 70, 88, 760, 778, 1360, 1378],
      kickers: [
        { z: 225, signZ: 190, h: 1.45 },
        { z: 985, signZ: 950, h: 1.65 },
        { z: 1620, signZ: 1584, h: 1.55 },
      ],
      rockGardens: [
        { z: 365, signZ: 324, halfLen: 9 },
        { z: 540, signZ: 495, halfLen: 11 },
        { z: 1210, signZ: 1164, halfLen: 12 },
        { z: 1575, signZ: 1530, halfLen: 11 },
      ],
      bridge: { z: 410, signZ: 363, zMin: 398, zMax: 422 },
      woodDrop: { z: 870, signZ: 830, zMin: 865, zMax: 877 },
      wallRide: { z: 1120, signZ: 1073, zMin: 1108, zMax: 1132 },
      splitZones: [
        {
          id: 'sp-early',
          zMin: 155,
          zMax: 210,
          aLineSide: -1,
          kind: 'high_berm',
          aLineWidth: 2.35,
          aLineRoughness: 0.80,
          aLineTimeGainSec: 1.7,
          aLineDropHeight: 0.45,
          bLineExtraWidth: 1.65,
          aLineHasRockStep: true,
        },
        {
          id: 'sp-mid',
          zMin: 690,
          zMax: 745,
          aLineSide: 1,
          kind: 'gap_kicker',
          aLineWidth: 2.25,
          aLineRoughness: 0.84,
          aLineTimeGainSec: 1.9,
          aLineDropHeight: 0.50,
          bLineExtraWidth: 1.6,
          aLineHasRockStep: true,
        },
        {
          id: 'sp-late',
          zMin: 1445,
          zMax: 1505,
          aLineSide: -1,
          kind: 'rock_chute',
          aLineWidth: 2.2,
          aLineRoughness: 0.88,
          aLineTimeGainSec: 2.1,
          aLineDropHeight: 0.54,
          bLineExtraWidth: 1.55,
          aLineHasRockStep: true,
        },
      ],
      wetRootZones: [
        { zStart: 270, zEnd: 312, angleRad: 0.39, density: 0.74, slipperiness: 0.76, label: 'Кедровые корни' },
        { zStart: 605, zEnd: 650, angleRad: -0.44, density: 0.78, slipperiness: 0.80, label: 'Сырой серпантин' },
        { zStart: 1020, zEnd: 1068, angleRad: 0.41, density: 0.82, slipperiness: 0.82, label: 'Ущелье корней' },
        { zStart: 1300, zEnd: 1344, angleRad: -0.47, density: 0.80, slipperiness: 0.84, label: 'Мокрый спуск' },
      ],
      offCamberZones: [
        { zStart: 460, zEnd: 495, camberAngleRad: 0.15, side: -1, label: 'Крутой траверс' },
        { zStart: 910, zEnd: 948, camberAngleRad: 0.17, side: 1, label: 'Перевальный крен' },
        { zStart: 1660, zEnd: 1692, camberAngleRad: 0.16, side: -1, label: 'Срывной косогор' },
      ],
      splitZone: null,
      finishStepUp: 1740,
      finishArch: 1840,
    },
    atmosphere: {
      preset: 'crisp-dawn',
      sunColor: 0xfff0dc,
      sunIntensity: 2.95,
      fogColor: 0xb7c9dc,
      fogDensity: 0.0019,
      skyTop: 0x3b6396,
      skyHorizon: 0xdbe6f2,
      accentHex: 0xff3d9a,
    },
    sceneryStyle: {
      treeDensity: 1.25,
      boulderDensity: 1.05,
      undergrowthDensity: 1.15,
    },
  },

  {
    id: 'black-snake',
    name: 'BLACK SNAKE DH',
    subtitle: 'Кубок мира • Камни, дропы и уклон',
    difficulty: 'Экстрим',
    difficultyLevel: 3,
    approxLengthKm: 2.41,
    approxDurationLabel: '2:18',
    dropM: 643,
    finishZ: 1920,
    startZ: 8,
    courseLength: 1960,
    terrainHalfWidth: 112,
    baseHalfWidth: 1.42,
    shoulderMargin: 0.44,
    startElevation: 690,
    avgSlope: 0.335,
    goldSec: 138.0,
    silverSec: 156.0,
    medals: {
      author: 128.0,
      gold: 138.0,
      silver: 156.0,
      bronze: 184.0,
    },
    checkpoints: [330, 650, 970, 1290, 1610],
    sectorNames: [
      'ЧЁРНЫЙ СТАРТ',
      'СКАЛЬНЫЙ МОСТ',
      'КРЫЛО УЩЕЛЬЯ',
      'ГАДЮЧИЙ ХРЕБЕТ',
      'ПРОРЫВ К ФИНИШУ',
    ],
    sectorRatios: [0.168, 0.336, 0.503, 0.671, 0.838],
    spinePoints: [
      { z: -30, x: 0, bank: 0 },
      { z: 30, x: 0, bank: 0 },
      { z: 88, x: -30, bank: -0.40 },
      { z: 136, x: -40, bank: -0.08 },
      { z: 194, x: -26, bank: 0.06 },
      { z: 266, x: 48, bank: 0.52 },
      { z: 330, x: 64, bank: 0.54 },
      { z: 378, x: 18, bank: 0.0 },
      { z: 432, x: 16, bank: 0.0 },
      { z: 494, x: -56, bank: -0.54 },
      { z: 560, x: -64, bank: -0.40 },
      { z: 600, x: -36, bank: -0.04 },
      { z: 654, x: -24, bank: 0.04 },
      { z: 722, x: 52, bank: 0.52 },
      { z: 790, x: 64, bank: 0.52 },
      { z: 856, x: 20, bank: -0.04 },
      { z: 924, x: 18, bank: 0.0 },
      { z: 996, x: -48, bank: -0.50 },
      { z: 1062, x: -44, bank: 0.0 },
      { z: 1126, x: 44, bank: 0.50 },
      { z: 1196, x: 62, bank: 0.16 },
      { z: 1268, x: 46, bank: -0.06 },
      { z: 1344, x: -44, bank: -0.50 },
      { z: 1418, x: -66, bank: -0.56 },
      { z: 1502, x: 18, bank: 0.28 },
      { z: 1590, x: 60, bank: 0.52 },
      { z: 1662, x: 34, bank: -0.22 },
      { z: 1756, x: -16, bank: -0.04 },
      { z: 1888, x: 0, bank: 0 },
      { z: 1970, x: 0, bank: 0 },
    ],
    features: {
      pumpRollers: [44, 60, 480, 496, 1110, 1126],
      kickers: [
        { z: 165, signZ: 128, h: 1.75 },
        { z: 620, signZ: 582, h: 1.85 },
        { z: 1235, signZ: 1196, h: 1.90 },
        { z: 1755, signZ: 1716, h: 1.65 },
      ],
      rockGardens: [
        { z: 270, signZ: 223, halfLen: 12 },
        { z: 540, signZ: 495, halfLen: 12 },
        { z: 755, signZ: 707, halfLen: 13 },
        { z: 1345, signZ: 1297, halfLen: 14 },
        { z: 1645, signZ: 1598, halfLen: 13 },
      ],
      bridge: { z: 405, signZ: 358, zMin: 393, zMax: 417 },
      woodDrop: { z: 895, signZ: 856, zMin: 890, zMax: 902 },
      wallRide: { z: 1030, signZ: 983, zMin: 1018, zMax: 1042 },
      splitZones: [
        {
          id: 'bs-early',
          zMin: 194,
          zMax: 243,
          aLineSide: 1,
          kind: 'rock_chute',
          aLineWidth: 2.2,
          aLineRoughness: 0.86,
          aLineTimeGainSec: 2.0,
          aLineDropHeight: 0.52,
          bLineExtraWidth: 1.5,
          aLineHasRockStep: true,
        },
        {
          id: 'bs-mid',
          zMin: 810,
          zMax: 865,
          aLineSide: -1,
          kind: 'high_berm',
          aLineWidth: 2.15,
          aLineRoughness: 0.91,
          aLineTimeGainSec: 2.2,
          aLineDropHeight: 0.58,
          bLineExtraWidth: 1.45,
          aLineHasRockStep: true,
        },
        {
          id: 'bs-late',
          zMin: 1470,
          zMax: 1535,
          aLineSide: 1,
          kind: 'gap_kicker',
          aLineWidth: 2.1,
          aLineRoughness: 0.95,
          aLineTimeGainSec: 2.4,
          aLineDropHeight: 0.65,
          bLineExtraWidth: 1.4,
          aLineHasRockStep: true,
        },
      ],
      wetRootZones: [
        { zStart: 300, zEnd: 344, angleRad: -0.48, density: 0.86, slipperiness: 0.86, label: 'Чёрные корни' },
        { zStart: 660, zEnd: 706, angleRad: 0.54, density: 0.90, slipperiness: 0.89, label: 'Мокрый гребень' },
        { zStart: 940, zEnd: 985, angleRad: -0.58, density: 0.94, slipperiness: 0.92, label: 'Змеиный узел' },
        { zStart: 1380, zEnd: 1428, angleRad: 0.56, density: 0.96, slipperiness: 0.94, label: 'Сырой уступ' },
        { zStart: 1680, zEnd: 1724, angleRad: -0.52, density: 0.92, slipperiness: 0.91, label: 'Финишные корни' },
      ],
      offCamberZones: [
        { zStart: 445, zEnd: 482, camberAngleRad: 0.19, side: 1, label: 'Скальный срез' },
        { zStart: 565, zEnd: 602, camberAngleRad: 0.21, side: -1, label: 'Глубокий офф-кембер' },
        { zStart: 1140, zEnd: 1185, camberAngleRad: 0.20, side: 1, label: 'Обрывной траверс' },
        { zStart: 1555, zEnd: 1602, camberAngleRad: 0.22, side: -1, label: 'Гадючий косогор' },
      ],
      splitZone: null,
      finishStepUp: 1820,
      finishArch: 1920,
    },
    atmosphere: {
      preset: 'amber-dusk',
      sunColor: 0xffb370,
      sunIntensity: 3.30,
      fogColor: 0xc29e96,
      fogDensity: 0.0021,
      skyTop: 0x454e7a,
      skyHorizon: 0xeb9e78,
      accentHex: 0xff3d9a,
    },
    sceneryStyle: {
      treeDensity: 0.90,
      boulderDensity: 1.55,
      undergrowthDensity: 0.85,
    },
  },
];

// Backward compatibility: point legacy features.splitZone to the late split zone object.
for (const track of TRACK_CATALOG) {
  const zones = track.features.splitZones;
  if (Array.isArray(zones) && zones.length > 0) {
    track.features.splitZone = zones[zones.length - 1];
  }
}

/**
 * Retrieve a track configuration by its id.
 * Falls back to the default track (`roseline-classic`) if not found.
 *
 * @param {string} [trackId]
 * @returns {typeof TRACK_CATALOG[number]}
 */
export function getTrackConfig(trackId) {
  if (trackId) {
    const match = TRACK_CATALOG.find((track) => track.id === trackId);
    if (match) return match;
  }
  return TRACK_CATALOG.find((track) => track.id === DEFAULT_TRACK_ID) || TRACK_CATALOG[0];
}

/**
 * Retrieve the medal target times ({ author, gold, silver, bronze }) for a track.
 * Falls back to the default track if trackId is not found.
 *
 * @param {string} [trackId]
 * @returns {{ author: number, gold: number, silver: number, bronze: number }}
 */
export function getTrackMedals(trackId) {
  const track = getTrackConfig(trackId);
  return { ...track.medals };
}

/**
 * Evaluate the highest medal tier earned for a given finish time.
 *
 * @param {string} [trackId]
 * @param {number} timeSec
 * @returns {'author' | 'gold' | 'silver' | 'bronze' | null}
 */
export function evaluateMedal(trackId, timeSec) {
  if (!Number.isFinite(timeSec) || timeSec <= 0) return null;
  const medals = getTrackMedals(trackId);
  if (timeSec <= medals.author) return 'author';
  if (timeSec <= medals.gold) return 'gold';
  if (timeSec <= medals.silver) return 'silver';
  if (timeSec <= medals.bronze) return 'bronze';
  return null;
}

/**
 * Map a medal tier to its numeric rank (0 = none, 1 = bronze, 2 = silver, 3 = gold, 4 = author).
 *
 * @param {string | null | undefined} tier
 * @returns {number}
 */
export function getMedalRank(tier) {
  switch (tier) {
    case 'bronze': return 1;
    case 'silver': return 2;
    case 'gold': return 3;
    case 'author': return 4;
    default: return 0;
  }
}

/**
 * Return the next faster medal tier to chase given a player's personal best time.
 * Returns gold when no valid PB exists yet, and null if Author medal is already beaten.
 *
 * @param {string} [trackId]
 * @param {number | null | undefined} bestTimeSec
 * @returns {{ tier: 'bronze' | 'silver' | 'gold' | 'author', label: string, targetSec: number } | null}
 */
export function getNextMedalTarget(trackId, bestTimeSec) {
  const medals = getTrackMedals(trackId);
  if (bestTimeSec == null || !Number.isFinite(bestTimeSec) || bestTimeSec <= 0) {
    return { tier: 'gold', label: MEDAL_LABELS.gold, targetSec: medals.gold };
  }
  for (const tier of MEDAL_TIERS) {
    const targetSec = medals[tier];
    if (bestTimeSec > targetSec) {
      return { tier, label: MEDAL_LABELS[tier], targetSec };
    }
  }
  return null;
}

/**
 * Compute cumulative target split times for a track's 5 checkpoints from a total target time.
 *
 * @param {string} [trackId]
 * @param {number} [targetTotalSec]
 * @returns {number[]}
 */
export function getTargetSplitTimes(trackId, targetTotalSec) {
  const track = getTrackConfig(trackId);
  const totalSec = Number.isFinite(targetTotalSec) && targetTotalSec > 0
    ? targetTotalSec
    : track.medals.gold;
  return track.sectorRatios.map((ratio) => Number((totalSec * ratio).toFixed(2)));
}

