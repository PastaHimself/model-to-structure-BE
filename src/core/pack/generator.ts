import { M2SError } from '../diagnostics.js';
import { LIMITS } from '../limits.js';
import { decodeStructure } from '../structure/index.js';
import { compareStrings, type Vec3 } from '../types.js';
import { parseBehaviorPackConfig } from './config.js';
import {
  FEATURE_RULES_FORMAT,
  PACK_MANIFEST_FORMAT,
  PACK_MIN_ENGINE_VERSION,
  STRUCTURE_FEATURE_FORMAT,
  type BehaviorPackConfig,
  type BehaviorPackResult,
  type PackAssetConfig,
  type PackFile,
  type PackRotation,
  type PackStructureReport,
} from './types.js';
import { uuidV5 } from './uuid.js';

const encoder = new TextEncoder();

function jsonBytes(value: unknown): Uint8Array {
  const text = JSON.stringify(value, null, 2);
  return encoder.encode(`${text}\n`);
}

function facingDirection(rotation: PackRotation): string {
  switch (rotation) {
    case 0: return 'north';
    case 90: return 'east';
    case 180: return 'south';
    case 270: return 'west';
    case 'random': return 'random';
  }
}

function isZeroOffset(offset: Vec3): boolean {
  return offset[0] === 0 && offset[1] === 0 && offset[2] === 0;
}

function structureFeature(config: BehaviorPackConfig, asset: PackAssetConfig): unknown {
  const constraints: Record<string, unknown> = {};
  if (asset.constraints.grounded) constraints.grounded = {};
  if (asset.constraints.unburied) constraints.unburied = {};
  if (asset.constraints.leveledMaxSteepness !== null) {
    constraints.leveled = { max_steepness: asset.constraints.leveledMaxSteepness };
  }
  if (asset.constraints.blockIntersectionAllowlist.length > 0) {
    constraints.block_intersection = {
      block_allowlist: asset.constraints.blockIntersectionAllowlist,
      only_check_intersection_for_motion_blocking_blocks: asset.constraints.onlyCheckMotionBlocking,
    };
  }
  return {
    format_version: STRUCTURE_FEATURE_FORMAT,
    'minecraft:structure_template_feature': {
      description: { identifier: `${config.namespace}:${asset.id}` },
      structure_name: asset.structureId,
      adjustment_radius: asset.adjustmentRadius,
      facing_direction: facingDirection(asset.rotation),
      ground_level: asset.groundLevel,
      ...(Object.keys(constraints).length === 0 ? {} : { constraints }),
    },
  };
}

function scatterFeature(identifier: string, placesFeature: string, assetOffset: Vec3 | null, config?: BehaviorPackConfig): unknown {
  const body: Record<string, unknown> = {
    description: { identifier },
    places_feature: placesFeature,
    iterations: 1,
    scatter_chance: config?.scatterChance ?? 100,
    x: assetOffset?.[0] ?? 0,
    y: assetOffset?.[1] ?? 0,
    z: assetOffset?.[2] ?? 0,
  };
  return { format_version: STRUCTURE_FEATURE_FORMAT, 'minecraft:scatter_feature': body };
}

function heightmapExpression(offsetY: number): string {
  const base = 'query.heightmap(variable.worldx, variable.worldz)';
  if (offsetY === 0) return base;
  return `${base} ${offsetY > 0 ? '+' : '-'} ${Math.abs(offsetY)}`;
}

function featureRule(config: BehaviorPackConfig, scatterId: string): unknown {
  const biomeConditions = config.biomeTags.map((tag) => ({
    test: 'has_biome_tag',
    operator: '==',
    value: tag,
  }));
  const biomeFilter = biomeConditions.length === 1
    ? biomeConditions
    : [{ any_of: biomeConditions }];
  return {
    format_version: FEATURE_RULES_FORMAT,
    'minecraft:feature_rules': {
      description: {
        identifier: `${config.namespace}:${config.id}`,
        places_feature: scatterId,
      },
      conditions: {
        placement_pass: 'surface_pass',
        'minecraft:biome_filter': biomeFilter,
      },
      distribution: {
        iterations: config.density,
        coordinate_eval_order: 'zxy',
        x: { distribution: 'uniform', extent: [config.offset[0], config.offset[0] + 15] },
        y: heightmapExpression(config.offset[1]),
        z: { distribution: 'uniform', extent: [config.offset[2], config.offset[2] + 15] },
      },
    },
  };
}

/**
 * Generates a complete behavior-pack directory image without filesystem access.
 * Every referenced binary is independently decoded before any output is returned.
 */
export function generateBehaviorPack(input: unknown, structures: Readonly<Record<string, Uint8Array>>): BehaviorPackResult {
  const config = parseBehaviorPackConfig(input);
  const files: PackFile[] = [];
  const paths = new Set<string>();
  let totalBytes = 0;
  const addFile = (path: string, data: Uint8Array, copy = false): void => {
    if (paths.has(path)) throw new M2SError('PACK_OUTPUT_COLLISION', `Duplicate pack output path: ${path}`);
    if (totalBytes + data.byteLength > LIMITS.maxPackOutputBytes) {
      throw new M2SError('LIMIT_PACK_OUTPUT', `Pack output exceeds ${LIMITS.maxPackOutputBytes} bytes`);
    }
    paths.add(path);
    const output = copy ? data.slice() : data;
    totalBytes += output.byteLength;
    files.push({ path, data: output });
  };

  const decodedSources = new Map<string, ReturnType<typeof decodeStructure>>();
  const structureSources = new Map<string, string>();
  const structurePaths = new Map<string, string>();
  const structureReports: PackStructureReport[] = [];
  for (const asset of config.assets) {
    const source = structures[asset.structure];
    if (!(source instanceof Uint8Array)) {
      throw new M2SError('PACK_STRUCTURE_MISSING', `No binary supplied for structure map key: ${asset.structure}`, {
        jsonPath: `pack.assets.${asset.id}.structure`,
      });
    }
    let decoded = decodedSources.get(asset.structure);
    if (decoded === undefined) {
      decoded = decodeStructure(source);
      decodedSources.set(asset.structure, decoded);
    }
    if (asset.groundLevel >= decoded.size[1]) {
      throw new M2SError('PACK_GROUND_LEVEL_INVALID', `Ground level ${asset.groundLevel} is outside structure height ${decoded.size[1]}`, {
        jsonPath: `pack.assets.${asset.id}.groundLevel`,
      });
    }
    const previousSource = structureSources.get(asset.structureId);
    if (previousSource !== undefined && previousSource !== asset.structure) {
      throw new M2SError('PACK_STRUCTURE_REFERENCE_CONFLICT', `${asset.structureId} refers to multiple source structures`);
    }
    structureSources.set(asset.structureId, asset.structure);
    const structureName = asset.structureId.replace(':', '/');
    const path = `structures/${structureName}.mcstructure`;
    const previousPath = structurePaths.get(path);
    if (previousPath !== undefined && previousPath !== asset.structureId) {
      throw new M2SError('PACK_STRUCTURE_FILENAME_COLLISION', `${path} would contain both ${previousPath} and ${asset.structureId}`);
    }
    if (previousPath === undefined) {
      structurePaths.set(path, asset.structureId);
      addFile(path, source, true);
      structureReports.push({ id: asset.structureId, path, size: decoded.size, bytes: source.byteLength });
    }
  }

  const featureIds: string[] = [];
  const weightedEntries: Array<readonly [string, number]> = [];
  for (const asset of config.assets) {
    const baseId = `${config.namespace}:${asset.id}`;
    featureIds.push(baseId);
    addFile(`features/${asset.id}.json`, jsonBytes(structureFeature(config, asset)));
    let placedId = baseId;
    if (!isZeroOffset(asset.offset)) {
      placedId = `${config.namespace}:${asset.id}_offset`;
      featureIds.push(placedId);
      addFile(`features/${asset.id}_offset.json`, jsonBytes(scatterFeature(placedId, baseId, asset.offset)));
    }
    weightedEntries.push([placedId, asset.weight]);
  }

  const distributionId = `${config.namespace}:${config.id}_distribution`;
  featureIds.push(distributionId);
  addFile(`features/${config.id}_distribution.json`, jsonBytes({
    format_version: STRUCTURE_FEATURE_FORMAT,
    'minecraft:weighted_random_feature': {
      description: { identifier: distributionId },
      features: weightedEntries,
    },
  }));

  const scatterId = `${config.namespace}:${config.id}_scatter`;
  featureIds.push(scatterId);
  addFile(`features/${config.id}_scatter.json`, jsonBytes(scatterFeature(scatterId, distributionId, null, config)));
  const featureRuleId = `${config.namespace}:${config.id}`;
  addFile(`feature_rules/${config.id}.json`, jsonBytes(featureRule(config, scatterId)));

  const headerUuid = uuidV5(`model-to-structure-be:${config.namespace}:${config.id}:header`);
  const moduleUuid = uuidV5(`model-to-structure-be:${config.namespace}:${config.id}:module`);
  addFile('manifest.json', jsonBytes({
    format_version: PACK_MANIFEST_FORMAT,
    header: {
      name: config.name,
      description: config.description,
      uuid: headerUuid,
      version: config.version,
      min_engine_version: PACK_MIN_ENGINE_VERSION,
    },
    modules: [{
      type: 'data',
      description: config.description,
      uuid: moduleUuid,
      version: config.version,
    }],
  }));

  files.sort((left, right) => compareStrings(left.path, right.path));
  structureReports.sort((left, right) => compareStrings(left.id, right.id));
  featureIds.sort(compareStrings);
  return Object.freeze({
    config,
    files: Object.freeze(files),
    headerUuid,
    moduleUuid,
    featureIds: Object.freeze(featureIds),
    featureRuleId,
    structures: Object.freeze(structureReports),
    totalBytes,
  });
}
