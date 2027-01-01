import { describe, expect, it } from 'vitest';
import { M2SError } from '../../src/core/diagnostics.js';
import {
  generateBehaviorPack,
  parseBehaviorPackConfig,
  uuidV5,
  validateBehaviorPackFiles,
  type PackFile,
} from '../../src/core/pack/index.js';
import {
  BLOCK_PERMUTATION_VERSION,
  decodeStructure,
  encodeStructure,
} from '../../src/core/structure/index.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function structureBytes(name = 'minecraft:stone'): Uint8Array {
  return encodeStructure({
    formatVersion: 1,
    size: [1, 1, 1],
    primary: Int32Array.of(0),
    secondary: Int32Array.of(-1),
    palette: [{ name, states: {}, version: BLOCK_PERMUTATION_VERSION }],
    entities: [],
    blockPositionData: {},
    worldOrigin: [0, 0, 0],
  });
}

function config(): Record<string, unknown> {
  return {
    namespace: 'm2s',
    id: 'forest',
    name: 'Test Forest',
    description: 'Offline test pack',
    version: [1, 2, 3],
    biomeTags: ['taiga', 'forest'],
    density: 3,
    scatterChance: 75,
    offset: [2, 1, -2],
    assets: [{
      id: 'pine',
      structure: 'pine.mcstructure',
      rotation: 90,
      weight: 2,
      offset: [1, 0, -1],
      groundLevel: 0,
      adjustmentRadius: 2,
      constraints: {
        grounded: true,
        unburied: true,
        leveledMaxSteepness: 2,
        blockIntersectionAllowlist: ['minecraft:air'],
        onlyCheckMotionBlocking: true,
      },
    }],
  };
}

function generate(input: unknown = config(), structures: Readonly<Record<string, Uint8Array>> = { 'pine.mcstructure': structureBytes() }) {
  return generateBehaviorPack(input, structures);
}

function readJson(files: readonly PackFile[], path: string): unknown {
  const file = files.find((candidate) => candidate.path === path);
  if (file === undefined) throw new Error(`Missing ${path}`);
  return JSON.parse(decoder.decode(file.data)) as unknown;
}

function expectCode(operation: () => unknown, code: string): void {
  try {
    operation();
    throw new Error(`Expected ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(M2SError);
    expect((error as M2SError).code).toBe(code);
  }
}

describe('behavior pack generation', () => {
  it('derives standard UUIDv5 values without Node crypto', () => {
    expect(uuidV5('python.org')).toBe('886313e1-3b8a-5372-9b90-0c9aee199e5d');
    expect(uuidV5('python.org')).toBe(uuidV5('python.org'));
    expect(uuidV5('other.org')).not.toBe(uuidV5('python.org'));
  });

  it('normalizes defaults and rejects invalid external configuration', () => {
    const parsed = parseBehaviorPackConfig({
      namespace: 'm2s',
      id: 'forest',
      name: 'Forest',
      assets: [{ id: 'pine', structure: 'pine.mcstructure' }],
    });
    expect(parsed.assets[0]).toMatchObject({
      structureId: 'm2s:pine',
      rotation: 0,
      weight: 1,
      offset: [0, 0, 0],
      groundLevel: 0,
      constraints: {
        grounded: true,
        unburied: true,
        blockIntersectionAllowlist: ['minecraft:air'],
      },
    });
    expect(parsed.biomeTags).toEqual(['overworld']);

    expectCode(() => parseBehaviorPackConfig({ ...config(), namespace: 'Bad Namespace' }), 'PACK_CONFIG_INVALID');
    expectCode(() => parseBehaviorPackConfig({ ...config(), assets: [{ id: 'pine', structure: 'x', rotation: 45 }] }), 'PACK_CONFIG_INVALID');
    expectCode(() => parseBehaviorPackConfig({ ...config(), assets: [{ id: 'pine', structure: '../x' }] }), 'PACK_CONFIG_INVALID');
    expectCode(() => parseBehaviorPackConfig({
      ...config(),
      assets: [
        { id: 'pine', structure: 'x' },
        { id: 'pine', structure: 'y' },
      ],
    }), 'PACK_DUPLICATE_IDENTIFIER');
    expectCode(() => parseBehaviorPackConfig({
      ...config(),
      assets: Array.from({ length: 257 }, (_, index) => ({ id: `pine_${index}`, structure: 'x' })),
    }), 'LIMIT_PACK_ASSETS');
  });

  it('emits a complete deterministic pack and independently validates it', () => {
    const source = structureBytes('minecraft:oak_log');
    const result = generate(config(), { 'pine.mcstructure': source });
    expect(result.files.map((file) => file.path)).toEqual([
      'feature_rules/forest.json',
      'features/forest_distribution.json',
      'features/forest_scatter.json',
      'features/pine.json',
      'features/pine_offset.json',
      'manifest.json',
      'structures/m2s/pine.mcstructure',
    ]);
    expect(result.headerUuid).not.toBe(result.moduleUuid);
    expect(result.headerUuid[14]).toBe('5');
    expect(result.structures).toEqual([{ id: 'm2s:pine', path: 'structures/m2s/pine.mcstructure', size: [1, 1, 1], bytes: source.length }]);
    expect(decodeStructure(result.files.find((file) => file.path === 'structures/m2s/pine.mcstructure')?.data ?? new Uint8Array()).palette[0]?.name).toBe('minecraft:oak_log');

    expect(readJson(result.files, 'manifest.json')).toMatchObject({
      format_version: 2,
      header: {
        name: 'Test Forest',
        uuid: result.headerUuid,
        version: [1, 2, 3],
        min_engine_version: [1, 26, 70],
      },
      modules: [{ type: 'data', uuid: result.moduleUuid, version: [1, 2, 3] }],
    });
    expect(readJson(result.files, 'features/pine.json')).toMatchObject({
      format_version: '1.20.30',
      'minecraft:structure_template_feature': {
        description: { identifier: 'm2s:pine' },
        structure_name: 'm2s:pine',
        facing_direction: 'east',
        ground_level: 0,
        adjustment_radius: 2,
        constraints: {
          grounded: {},
          unburied: {},
          leveled: { max_steepness: 2 },
          block_intersection: {
            block_allowlist: ['minecraft:air'],
            only_check_intersection_for_motion_blocking_blocks: true,
          },
        },
      },
    });
    expect(readJson(result.files, 'features/pine_offset.json')).toMatchObject({
      'minecraft:scatter_feature': {
        places_feature: 'm2s:pine',
        iterations: 1,
        scatter_chance: 100,
        x: 1,
        y: 0,
        z: -1,
      },
    });
    expect(readJson(result.files, 'features/forest_distribution.json')).toMatchObject({
      'minecraft:weighted_random_feature': {
        features: [['m2s:pine_offset', 2]],
      },
    });
    expect(readJson(result.files, 'features/forest_scatter.json')).toMatchObject({
      'minecraft:scatter_feature': {
        places_feature: 'm2s:forest_distribution',
        iterations: 1,
        scatter_chance: 75,
        x: 0,
        z: 0,
      },
    });
    expect(readJson(result.files, 'feature_rules/forest.json')).toMatchObject({
      format_version: '1.13.0',
      'minecraft:feature_rules': {
        description: { identifier: 'm2s:forest', places_feature: 'm2s:forest_scatter' },
        distribution: {
          iterations: 3,
          x: { distribution: 'uniform', extent: [2, 17] },
          y: 'query.heightmap(variable.worldx, variable.worldz) + 1',
          z: { distribution: 'uniform', extent: [-2, 13] },
        },
      },
    });

    expect(validateBehaviorPackFiles(result.files)).toMatchObject({
      valid: true,
      files: 7,
      structures: 1,
      features: 4,
      featureRules: 1,
      headerUuid: result.headerUuid,
      moduleUuid: result.moduleUuid,
    });
    const repeated = generate(config(), { 'pine.mcstructure': source });
    expect(repeated.files).toEqual(result.files);
  });

  it('canonicalizes asset order and shares identical structure references', () => {
    const first = config();
    first.assets = [
      { id: 'pine_b', structure: 'shared.mcstructure', structureId: 'm2s:shared', rotation: 180 },
      { id: 'pine_a', structure: 'shared.mcstructure', structureId: 'm2s:shared', rotation: 0 },
    ];
    const second = config();
    second.assets = [...(first.assets as unknown[]).reverse()];
    const source = structureBytes();
    const left = generate(first, { 'shared.mcstructure': source });
    const right = generate(second, { 'shared.mcstructure': source });
    expect(left.files).toEqual(right.files);
    expect(left.structures).toHaveLength(1);
    expect(left.files.filter((file) => file.path.startsWith('structures/'))).toHaveLength(1);
    expect(validateBehaviorPackFiles(left.files).valid).toBe(true);
  });

  it('validates structure references, ground levels, and binary input before output', () => {
    expectCode(() => generate({ ...config(), namespace: '..' }), 'PACK_CONFIG_INVALID');
    expectCode(() => generate({ ...config(), assets: [{ id:'x', structure:'pine.mcstructure', structureId:'..:pine' }] }), 'PACK_CONFIG_INVALID');
    expectCode(() => generate(config(), {}), 'PACK_STRUCTURE_MISSING');
    expectCode(() => generate(config(), { 'pine.mcstructure': Uint8Array.of(1, 2, 3) }), 'NBT_ROOT_INVALID');
    const highGround = config();
    highGround.assets = [{ id: 'pine', structure: 'pine.mcstructure', groundLevel: 1 }];
    expectCode(() => generate(highGround), 'PACK_GROUND_LEVEL_INVALID');
    const collision = config();
    collision.assets = [
      { id: 'a', structure: 'a', structureId: 'one:shared' },
      { id: 'b', structure: 'b', structureId: 'two:shared' },
    ];
    const namespaced = generate(collision, { a: structureBytes(), b: structureBytes() });
    expect(validateBehaviorPackFiles(namespaced.files).structures).toBe(2);
  });

  it('rejects tampered files through independent validation', () => {
    const result = generate();
    expectCode(() => validateBehaviorPackFiles([...result.files, result.files[0] as PackFile]), 'PACK_OUTPUT_COLLISION');
    expectCode(() => validateBehaviorPackFiles([{ path: '../escape', data: new Uint8Array() }, ...result.files]), 'PACK_PATH_INVALID');
    expectCode(() => validateBehaviorPackFiles(result.files.filter((file) => file.path !== 'features/pine.json')), 'PACK_REFERENCE_INVALID');

    const brokenReference = result.files.map((file) => {
      if (file.path !== 'features/forest_distribution.json') return file;
      return { path: file.path, data: encoder.encode('{"format_version":"1.20.30","minecraft:weighted_random_feature":{"description":{"identifier":"m2s:forest_distribution"},"features":[["m2s:missing",1]]}}\n') };
    });
    expectCode(() => validateBehaviorPackFiles(brokenReference), 'PACK_REFERENCE_INVALID');

    const brokenBinary = result.files.map((file) => file.path.startsWith('structures/')
      ? { path: file.path, data: Uint8Array.from([...file.data, 0]) }
      : file);
    expectCode(() => validateBehaviorPackFiles(brokenBinary), 'NBT_TRAILING_DATA');

    const wrongEngine = result.files.map((file) => {
      if (file.path !== 'manifest.json') return file;
      const manifest = readJson(result.files, 'manifest.json') as { header: { min_engine_version: number[] } };
      manifest.header.min_engine_version = [1, 21, 0];
      return { path: file.path, data: encoder.encode(JSON.stringify(manifest)) };
    });
    expectCode(() => validateBehaviorPackFiles(wrongEngine), 'PACK_MIN_ENGINE_INVALID');
  });
});
