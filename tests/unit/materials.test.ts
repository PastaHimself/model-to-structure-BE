import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { M2SError } from '../../src/core/diagnostics.js';
import { convertBbmodel } from '../../src/core/engine.js';
import type { NormalizedElement, NormalizedGroup, NormalizedModel, TextureReference } from '../../src/core/model.js';
import {
  BUILTIN_PRESET_NAMES,
  MINIMAL_BLOCK_REGISTRY,
  createMaterialResolver,
  normalizeRegistry,
  resolveBlockPermutation,
  resolvePalette,
  validateRuleValue,
} from '../../src/core/materials/index.js';
import {
  BLOCK_PERMUTATION_VERSION,
  encodeStructure,
  permutationKey,
  type BlockPermutation,
} from '../../src/core/structure/index.js';
import type { Vec3 } from '../../src/core/types.js';
import { voxelize } from '../../src/core/voxelization.js';
import { readPineInput } from '../helpers/pine-fixtures.js';

type TestRecord = Record<string, unknown>;

function isRecord(value: unknown): value is TestRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function makeElement(
  uuid: string,
  material?: string,
  overrides: Partial<NormalizedElement> = {},
): NormalizedElement {
  return {
    uuid,
    name: uuid,
    groupPath: [],
    groupUuids: [],
    bounds: { min: [0, 0, 0], max: [1, 1, 1] },
    origin: [0, 0, 0],
    rotation: [0, 0, 0],
    stretch: [1, 1, 1],
    inflate: 0,
    ...(material === undefined ? {} : { material }),
    priority: 0,
    carve: false,
    export: true,
    visible: true,
    textureUuids: [],
    source: { index: 0, ownExport: true, ownVisible: true },
    ...overrides,
  };
}

function makeGroup(
  uuid: string,
  name: string,
  material?: string,
  parentUuid?: string,
  groupPath: readonly string[] = [name],
): NormalizedGroup {
  return {
    uuid,
    name,
    ...(parentUuid === undefined ? {} : { parentUuid }),
    groupPath,
    origin: [0, 0, 0],
    rotation: [0, 0, 0],
    ...(material === undefined ? {} : { material }),
    carve: false,
    export: true,
    visible: true,
  };
}

function makeTexture(uuid: string, name: string, path?: string): TextureReference {
  return { uuid, name, ...(path === undefined ? {} : { path }) };
}

function makeModel(
  elements: readonly NormalizedElement[],
  groups: readonly NormalizedGroup[] = [],
  textures: readonly TextureReference[] = [],
): NormalizedModel {
  return {
    formatVersion: '5.0',
    modelFormat: 'free',
    name: 'Materials test',
    metadata: {},
    elements,
    groups,
    textures,
    source: {
      elementCount: elements.length,
      groupCount: groups.length,
      textureCount: textures.length,
      exportedElementCount: elements.filter((element) => element.export).length,
    },
  };
}

function capture(operation: () => unknown): M2SError {
  try {
    operation();
  } catch (error) {
    if (error instanceof M2SError) return error;
    throw error;
  }
  throw new Error('Expected operation to throw M2SError');
}

function expectCode(operation: () => unknown, code: string): M2SError {
  const error = capture(operation);
  expect(error.code).toBe(code);
  return error;
}

function resolveOne(config: unknown, element: NormalizedElement, model = makeModel([element])) {
  return createMaterialResolver(config)(element, model);
}

function occupiedIndices(primary: Int32Array): number[] {
  const indices: number[] = [];
  primary.forEach((paletteIndex, index) => {
    if (paletteIndex >= 0) indices.push(index);
  });
  return indices;
}

function blockCount(structure: { readonly primary: Int32Array; readonly palette: readonly BlockPermutation[] }, name: string): number {
  let count = 0;
  for (const paletteIndex of structure.primary) {
    if (paletteIndex >= 0 && structure.palette[paletteIndex]?.name === name) count += 1;
  }
  return count;
}

const precedenceMaterials = {
  explicit: 'minecraft:stone',
  group: 'minecraft:oak_log',
  texture: 'minecraft:oak_leaves',
  fallback: 'minecraft:cobblestone',
};

describe('material palette loading and validation', () => {
  it('loads custom objects and JSON with typed generic and directional states', () => {
    const palette = resolvePalette({
      materials: {
        log: { block: 'minecraft:oak_log', states: { pillar_axis: 'x' } },
        leaves: { block: 'minecraft:oak_leaves', states: { persistent_bit: true, update_bit: false } },
        ladder: { block: 'minecraft:ladder', states: { facing_direction: 5 } },
        button: { block: 'minecraft:stone_button', states: { facing_direction: 3 } },
        snow: { block: 'minecraft:snow_layer', states: { covered_bit: true, height: 7 } },
        custom: { block: 'example:custom', states: { enabled: true, count: 4, label: 'hello' } },
      },
    });
    expect(palette.materials.log).toMatchObject({ name: 'minecraft:oak_log', states: { pillar_axis: 'x' } });
    expect(palette.materials.leaves).toMatchObject({
      name: 'minecraft:oak_leaves',
      states: { persistent_bit: true, update_bit: false },
    });
    expect(palette.materials.ladder?.states.facing_direction).toBe(5);
    expect(palette.materials.button?.states.facing_direction).toBe(3);
    expect(palette.materials.snow).toMatchObject({ states: { covered_bit: true, height: 7 } });
    expect(palette.materials.custom).toMatchObject({
      name: 'example:custom',
      states: { enabled: true, count: 4, label: 'hello' },
      version: BLOCK_PERMUTATION_VERSION,
    });

    const fromJson = resolvePalette(JSON.stringify({ materials: { stone: 'minecraft:stone' } }));
    expect(fromJson.materials.stone?.name).toBe('minecraft:stone');
    const direct = resolveBlockPermutation({ block: 'example:direct', states: { ok: true, number: 2, text: 'yes' } });
    expect(direct.states).toEqual({ ok: true, number: 2, text: 'yes' });
  });

  it('rejects invalid states, unknown states, versions, and circular aliases stably', () => {
    expectCode(() => resolvePalette({ materials: { bad: { block: 'minecraft:oak_log', states: { pillar_axis: 'q' } } } }), 'BLOCK_STATE_INVALID');
    expectCode(() => resolvePalette({ materials: { bad: { block: 'minecraft:oak_leaves', states: { persistent_bit: 1 } } } }), 'BLOCK_STATE_INVALID');
    expectCode(() => resolvePalette({ materials: { bad: { block: 'minecraft:oak_leaves', states: { update_bit: 'false' } } } }), 'BLOCK_STATE_INVALID');
    expectCode(() => resolvePalette({ materials: { bad: { block: 'minecraft:ladder', states: { facing_direction: 6 } } } }), 'BLOCK_STATE_INVALID');
    expectCode(() => resolvePalette({ materials: { bad: { block: 'minecraft:ladder', states: { facing_direction: 1.5 } } } }), 'BLOCK_STATE_INVALID');
    expectCode(() => resolvePalette({ materials: { bad: { block: 'minecraft:stone', states: { unknown: true } } } }), 'BLOCK_STATE_INVALID');
    expectCode(() => resolvePalette({ materials: { bad: { block: 'example:bad', states: { count: 1.5 } } } }), 'BLOCK_STATE_INVALID');
    expectCode(() => resolvePalette({ materials: { bad: { block: 'example:bad', states: { count: null } } } }), 'BLOCK_STATE_INVALID');
    expectCode(() => resolvePalette({ materials: { bad: { block: 'minecraft:stone', version: 1.5 } } }), 'BLOCK_VERSION_INVALID');
    expectCode(() => resolvePalette({ materials: { a: { material: 'b' }, b: { material: 'a' } } }), 'PALETTE_INVALID');
    expectCode(() => resolvePalette('{'), 'PALETTE_INVALID');
  });

  it('deduplicates permutations and sorts entries independent of input order', () => {
    const first = resolvePalette({ materials: {
      z: 'minecraft:stone',
      a: { block: 'minecraft:oak_leaves', states: { update_bit: false, persistent_bit: false } },
      alias: { material: 'z' },
      duplicate: { block: 'minecraft:oak_leaves', states: { persistent_bit: false, update_bit: false } },
    } });
    const second = resolvePalette({ materials: {
      duplicate: { block: 'minecraft:oak_leaves', states: { persistent_bit: false, update_bit: false } },
      alias: { material: 'z' },
      a: { block: 'minecraft:oak_leaves', states: { persistent_bit: false, update_bit: false } },
      z: 'minecraft:stone',
    } });
    expect(first.entries.map((entry) => entry.material)).toEqual(['a', 'alias', 'duplicate', 'z']);
    expect(first.entries.map((entry) => entry.material)).toEqual(second.entries.map((entry) => entry.material));
    expect(first.palette).toEqual(second.palette);
    expect(first.materials).toEqual(second.materials);
    expect(first.palette).toHaveLength(2);
    expect(new Set(first.palette.map((permutation) => permutationKey(permutation))).size).toBe(first.palette.length);
  });
});

describe('material resolver precedence', () => {
  it('uses element override, nearest group, texture mapping, then explicit fallback', () => {
    const group = makeGroup('group-uuid', 'group', 'group');
    const texture = makeTexture('texture-uuid', 'texture.png');
    const common = {
      materials: precedenceMaterials,
      textures: { 'texture-uuid': 'texture' },
      fallback: 'fallback',
    };
    const groupedConfig = { ...common, groups: { 'group-uuid': 'group' } };
    const groupedElement = makeElement('element', 'explicit', {
      groupUuids: ['group-uuid'],
      groupPath: ['group'],
      textureUuids: ['texture-uuid'],
    });
    const groupedModel = makeModel([groupedElement], [group], [texture]);
    expect(resolveOne(groupedConfig, groupedElement, groupedModel)).toMatchObject({
      role: 'explicit',
      permutation: { name: 'minecraft:stone' },
    });

    const inheritedElement = makeElement('element', undefined, {
      groupUuids: ['group-uuid'],
      groupPath: ['group'],
      textureUuids: ['texture-uuid'],
    });
    const inheritedModel = makeModel([inheritedElement], [group], [texture]);
    expect(resolveOne(groupedConfig, inheritedElement, inheritedModel)).toMatchObject({
      role: 'group',
      permutation: { name: 'minecraft:oak_log' },
    });

    const textureElement = makeElement('element', undefined, { textureUuids: ['texture-uuid'] });
    const textureModel = makeModel([textureElement], [], [texture]);
    expect(resolveOne(common, textureElement, textureModel)).toMatchObject({
      role: 'texture',
      permutation: { name: 'minecraft:oak_leaves' },
    });

    const fallbackElement = makeElement('element');
    expect(resolveOne(common, fallbackElement)).toMatchObject({
      role: 'fallback',
      permutation: { name: 'minecraft:cobblestone' },
    });
  });

  it('inherits from the nearest nested mapped group and honors element overrides', () => {
    const root = makeGroup('root', 'root', 'stone');
    const middle = makeGroup('middle', 'middle', undefined, 'root', ['root', 'middle']);
    const leaf = makeGroup('leaf', 'leaf', 'canopy', 'middle', ['root', 'middle', 'leaf']);
    const element = makeElement('element', undefined, {
      groupUuids: ['root', 'middle', 'leaf'],
      groupPath: ['root', 'middle', 'leaf'],
    });
    const model = makeModel([element], [root, middle, leaf]);
    const resolver = createMaterialResolver({ preset: 'oak', fallback: 'stone' });
    expect(resolver(element, model)).toMatchObject({ role: 'canopy', permutation: { name: 'minecraft:oak_leaves' } });

    const withoutLeafMaterial = makeGroup('leaf', 'leaf', undefined, 'middle', ['root', 'middle', 'leaf']);
    const inherited = resolver(element, makeModel([element], [root, middle, withoutLeafMaterial]));
    expect(inherited).toMatchObject({ role: 'stone', permutation: { name: 'minecraft:stone' } });

    const overridden = makeElement('element', 'trunk', {
      groupUuids: ['root', 'middle', 'leaf'],
      groupPath: ['root', 'middle', 'leaf'],
    });
    expect(resolver(overridden, model)).toMatchObject({ role: 'trunk', permutation: { name: 'minecraft:oak_log' } });
  });

  it('maps texture UUIDs and model texture metadata deterministically', () => {
    const first = makeTexture('texture-a', 'a.png', 'textures/a.png');
    const second = makeTexture('texture-b', 'b.png', 'textures/b.png');
    const element = makeElement('element', undefined, { textureUuids: ['texture-b', 'texture-a'] });
    const model = makeModel([element], [], [second, first]);
    const byName = createMaterialResolver({
      materials: { canopy: 'minecraft:oak_leaves', trunk: 'minecraft:oak_log' },
      textureMaterials: { 'a.png': 'canopy', 'b.png': 'trunk' },
    });
    // UUID order, rather than object or element array order, breaks multiple matches.
    expect(byName(element, model)).toMatchObject({ role: 'canopy', permutation: { name: 'minecraft:oak_leaves' } });
    const byPath = createMaterialResolver({
      materials: { trunk: 'minecraft:oak_log' },
      textureMappings: { 'textures/b.png': 'trunk' },
    });
    const onlySecond = makeElement('element', undefined, { textureUuids: ['texture-b'] });
    expect(byPath(onlySecond, makeModel([onlySecond], [], [second]))).toMatchObject({
      role: 'trunk',
      permutation: { name: 'minecraft:oak_log' },
    });
  });

  it('throws MATERIAL_UNRESOLVED with element context instead of choosing an arbitrary block', () => {
    const element = makeElement('unknown-element', 'not-a-material', {
      groupUuids: ['group-uuid'],
      groupPath: ['parent', 'group'],
    });
    const model = makeModel([element], [makeGroup('group-uuid', 'group', 'stone', undefined, ['parent', 'group'])]);
    const error = expectCode(() => resolveOne({ preset: 'oak', fallback: 'stone' }, element, model), 'MATERIAL_UNRESOLVED');
    expect(error.context.elementUuid).toBe('unknown-element');
    expect(error.context.groupPath).toEqual(['parent', 'group']);

    const unmapped = makeElement('unmapped-element', undefined, { groupPath: ['parent'] });
    const missing = expectCode(() => resolveOne({ preset: 'oak' }, unmapped), 'MATERIAL_UNRESOLVED');
    expect(missing.context.elementUuid).toBe('unmapped-element');
    expect(missing.context.groupPath).toEqual(['parent']);

    const unknownGroup = makeElement('unknown-group', undefined, { groupUuids: ['group-uuid'], groupPath: ['group'] });
    const unknownGroupModel = makeModel([unknownGroup], [makeGroup('group-uuid', 'group', 'not-a-material')]);
    expectCode(() => resolveOne({ preset: 'oak', fallback: 'stone' }, unknownGroup, unknownGroupModel), 'MATERIAL_UNRESOLVED');
  });
});

describe('built-in presets and registry compatibility', () => {
  it('resolves every required preset and validates every preset permutation against the JSON registry', () => {
    const fixture: unknown = JSON.parse(readFileSync(new URL('../fixtures/block-registry.json', import.meta.url), 'utf8'));
    if (!isRecord(fixture) || !isRecord(fixture.blocks)) throw new Error('Invalid block registry fixture');
    const fixtureBlocks = fixture.blocks;
    const registry = normalizeRegistry(fixture);
    const expected: Readonly<Record<string, { material: string; name: string }>> = {
      oak: { material: 'trunk', name: 'minecraft:oak_log' },
      spruce: { material: 'trunk', name: 'minecraft:spruce_log' },
      birch: { material: 'trunk', name: 'minecraft:birch_log' },
      jungle: { material: 'trunk', name: 'minecraft:jungle_log' },
      dark_oak: { material: 'trunk', name: 'minecraft:dark_oak_log' },
      acacia: { material: 'trunk', name: 'minecraft:acacia_log' },
      mangrove: { material: 'trunk', name: 'minecraft:mangrove_log' },
      stone: { material: 'stone', name: 'minecraft:stone' },
      mossy_stone: { material: 'mossy', name: 'minecraft:mossy_stone_bricks' },
      snowy: { material: 'snow', name: 'minecraft:snow' },
      fantasy: { material: 'purpur', name: 'minecraft:purpur_block' },
    };

    for (const preset of BUILTIN_PRESET_NAMES) {
      const palette = resolvePalette({ preset });
      expect(palette.preset).toBe(preset);
      expect(palette.entries.length).toBeGreaterThan(0);
      const expectation = expected[preset];
      expect(expectation).toBeDefined();
      if (expectation === undefined) throw new Error(`Missing expectation for ${preset}`);
      const element = makeElement(`${preset}-element`, expectation.material);
      expect(resolveOne({ preset }, element)).toMatchObject({
        permutation: { name: expectation.name },
      });
      for (const entry of palette.entries) {
        const permutation = entry.permutation;
        expect(Object.prototype.hasOwnProperty.call(fixtureBlocks, permutation.name), `${preset}:${entry.material}:${permutation.name}`).toBe(true);
        const block = registry.blocks.get(permutation.name);
        expect(block, `${preset}:${entry.material}:${permutation.name}`).toBeDefined();
        if (block === undefined) throw new Error(`Missing registry block ${permutation.name}`);
        for (const [key, value] of Object.entries(permutation.states)) {
          const rule = block.states.get(key);
          expect(rule, `${preset}:${entry.material}:${key}`).toBeDefined();
          if (rule !== undefined) {
            expect(() => {
              validateRuleValue(permutation.name, key, value, rule);
            }).not.toThrow();
          }
        }
        for (const [key, rule] of block.states) {
          if (rule.default !== undefined) expect(permutation.states).toHaveProperty(key);
        }
      }
    }
    const fantasy = resolvePalette({ preset: 'fantasy' });
    expect(fantasy.materials.amethyst?.name).toBe('minecraft:amethyst_block');
    expect(fantasy.materials.purpur).toMatchObject({ name: 'minecraft:purpur_block', states: { pillar_axis: 'y' } });
    expect(resolvePalette({ preset: 'snowy' }).materials.snow?.name).toBe('minecraft:snow');
    expect(MINIMAL_BLOCK_REGISTRY.blocks['minecraft:snow_block']).toBeUndefined();
  });

  it('accepts preset spelling variants without changing the selected palette', () => {
    expect(resolvePalette({ preset: 'dark oak' }).preset).toBe('dark_oak');
    expect(resolvePalette({ preset: 'dark-oak' }).palette).toEqual(resolvePalette({ preset: 'dark_oak' }).palette);
    expect(resolvePalette({ preset: 'mossyStone' }).preset).toBe('mossy_stone');
  });
});

describe('voxelization integration', () => {
  it('keeps occupied coordinates invariant across palettes and deterministic across input order', () => {
    const trunkGroup = makeGroup('trunk-group', 'trunk', 'trunk');
    const canopyGroup = makeGroup('canopy-group', 'canopy', 'canopy');
    const trunk = makeElement('trunk', undefined, {
      groupUuids: ['trunk-group'], groupPath: ['trunk'], bounds: { min: [0, 0, 0] as Vec3, max: [1, 1, 1] as Vec3 },
    });
    const canopy = makeElement('canopy', undefined, {
      groupUuids: ['canopy-group'], groupPath: ['canopy'], bounds: { min: [2, 0, 0] as Vec3, max: [3, 1, 1] as Vec3 },
    });
    const model = makeModel([trunk, canopy], [trunkGroup, canopyGroup]);
    const oak = voxelize(model, { unitsPerBlock: 1 }, createMaterialResolver({ preset: 'oak' }));
    const spruce = voxelize(model, { unitsPerBlock: 1 }, createMaterialResolver({ preset: 'spruce' }));
    expect(occupiedIndices(spruce.structure.primary)).toEqual(occupiedIndices(oak.structure.primary));
    expect(spruce.report.dimensions).toEqual(oak.report.dimensions);
    expect(spruce.report.occupied).toBe(oak.report.occupied);
    expect(encodeStructure(spruce.structure)).not.toEqual(encodeStructure(oak.structure));

    const reversed = makeModel([canopy, trunk], [canopyGroup, trunkGroup]);
    const repeated = voxelize(reversed, { unitsPerBlock: 1 }, createMaterialResolver({ preset: 'oak' }));
    expect(encodeStructure(repeated.structure)).toEqual(encodeStructure(oak.structure));
  });

  it('plugs into the parent engine with the canonical oak preset config', () => {
    const result = convertBbmodel(readPineInput(), { unitsPerBlock: 1 }, createMaterialResolver({ preset: 'oak' }));
    expect(result.report.dimensions).toEqual([7, 11, 7]);
    expect(result.report.occupied).toBe(171);
    expect(result.report.empty).toBe(368);
    expect(result.report.overlaps).toBe(5);
    expect(result.report.roleDistribution).toMatchObject({ trunk: 9, canopy: 162 });
    expect(result.decoded.primary).toHaveLength(539);
    expect(blockCount(result.decoded, 'minecraft:oak_log')).toBe(9);
    expect(blockCount(result.decoded, 'minecraft:oak_leaves')).toBe(162);
  });
});
