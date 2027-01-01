// Unified registry for all 9 Downhill MTB Trail Environment 3D Modules
import { createTrailTrees } from './TrailTreesModule.js';
import { createTrailRocks } from './TrailRocksModule.js';
import { createTrailBridge } from './TrailBridgeModule.js';
import { createTrailJumpRamp } from './TrailJumpRampModule.js';
import { createTrailWallRide } from './TrailWallRideModule.js';
import { createTrailRaceGates } from './TrailRaceGatesModule.js';
import { createTrailFoliage } from './TrailFoliageModule.js';
import { createTrailSignageProps } from './TrailSignagePropsModule.js';
import { createWetRootsAssetPack } from './TrailWetRootsModule.js';

export {
  createTrailTrees,
  createTrailRocks,
  createTrailBridge,
  createTrailJumpRamp,
  createTrailWallRide,
  createTrailRaceGates,
  createTrailFoliage,
  createTrailSignageProps,
  createWetRootsAssetPack,
};

export function createFullTrailAssetPack(THREE, options = {}) {
  const wetRootsPack = createWetRootsAssetPack(THREE, options.seed ?? 3601);
  const pack = {
    trees: createTrailTrees(THREE, options),
    rocks: createTrailRocks(THREE, options),
    bridge: createTrailBridge(THREE, options),
    jumpRamp: createTrailJumpRamp(THREE, options),
    wallRide: createTrailWallRide(THREE, options),
    raceGates: createTrailRaceGates(THREE, options),
    foliage: createTrailFoliage(THREE, options),
    signage: createTrailSignageProps(THREE, options),
    wetRoots: wetRootsPack,
    wetRootCrossing: wetRootsPack.wetRootCrossing,
    aLineRockStep: wetRootsPack.aLineRockStep,
    offCamberWarningStake: wetRootsPack.offCamberWarningStake,
  };
  pack.dispose = () => {
    pack.trees?.dispose?.();
    pack.rocks?.dispose?.();
    pack.bridge?.dispose?.();
    pack.jumpRamp?.dispose?.();
    pack.wallRide?.dispose?.();
    pack.raceGates?.dispose?.();
    pack.foliage?.dispose?.();
    pack.signage?.dispose?.();
    wetRootsPack?.dispose?.();
  };
  return pack;
}

export async function createFullTrailAssetPackAsync(THREE, options = {}, onProgress = null) {
  const step = async (pct, label) => {
    if (typeof onProgress === 'function') await onProgress(pct, label);
  };
  await step(25, 'Сборка влажных корней и A-Line...');
  const wetRootsPack = createWetRootsAssetPack(THREE, options.seed ?? 3601);
  await step(27, 'Генерация альпийских елей...');
  const trees = createTrailTrees(THREE, options);
  await step(30, 'Генерация гранитных скал...');
  const rocks = createTrailRocks(THREE, options);
  await step(32, 'Сборка деревянного моста...');
  const bridge = createTrailBridge(THREE, options);
  await step(34, 'Сборка трамплинов и вылетов...');
  const jumpRamp = createTrailJumpRamp(THREE, options);
  await step(36, 'Сборка воллрайда...');
  const wallRide = createTrailWallRide(THREE, options);
  await step(38, 'Сборка стартовых и финишных ворот...');
  const raceGates = createTrailRaceGates(THREE, options);
  await step(39, 'Генерация листвы и кустарников...');
  const foliage = createTrailFoliage(THREE, options);
  await step(41, 'Сборка указателей трассы...');
  const signage = createTrailSignageProps(THREE, options);

  const pack = {
    trees,
    rocks,
    bridge,
    jumpRamp,
    wallRide,
    raceGates,
    foliage,
    signage,
    wetRoots: wetRootsPack,
    wetRootCrossing: wetRootsPack.wetRootCrossing,
    aLineRockStep: wetRootsPack.aLineRockStep,
    offCamberWarningStake: wetRootsPack.offCamberWarningStake,
  };
  pack.dispose = () => {
    pack.trees?.dispose?.();
    pack.rocks?.dispose?.();
    pack.bridge?.dispose?.();
    pack.jumpRamp?.dispose?.();
    pack.wallRide?.dispose?.();
    pack.raceGates?.dispose?.();
    pack.foliage?.dispose?.();
    pack.signage?.dispose?.();
    wetRootsPack?.dispose?.();
  };
  return pack;
}
