import { M2SError } from '../../src/core/diagnostics.js';
import type { NormalizedElement, NormalizedModel } from '../../src/core/model.js';
import { BLOCK_PERMUTATION_VERSION, type BlockPermutation } from '../../src/core/structure/index.js';
import { voxelize, type MaterialResolver, type VoxelizationOptions, type VoxelizationResult } from '../../src/core/voxelization.js';
import type { Vec3 } from '../../src/core/types.js';

const blocks: Readonly<Record<string, BlockPermutation>> = {
  stone: { name: 'minecraft:stone', states: {}, version: BLOCK_PERMUTATION_VERSION },
  trunk: { name: 'minecraft:oak_log', states: { pillar_axis: 'y' }, version: BLOCK_PERMUTATION_VERSION },
  leaves: { name: 'minecraft:oak_leaves', states: { persistent_bit: false, update_bit: false }, version: BLOCK_PERMUTATION_VERSION },
  air: { name: 'minecraft:air', states: {}, version: BLOCK_PERMUTATION_VERSION },
};

export const testMaterialResolver: MaterialResolver = (element) => {
  const role = element.material ?? 'stone';
  const permutation = blocks[role];
  if (permutation === undefined) throw new M2SError('TEST_MATERIAL_UNRESOLVED', `Unknown test material ${role}`);
  return { permutation, role };
};

export function makeElement(
  uuid: string,
  min: Vec3,
  max: Vec3,
  priority = 0,
  material = 'stone',
  overrides: Partial<NormalizedElement> = {},
): NormalizedElement {
  return {
    uuid,
    name: uuid,
    groupPath: [],
    groupUuids: [],
    bounds: { min, max },
    origin: [0, 0, 0],
    rotation: [0, 0, 0],
    stretch: [1, 1, 1],
    inflate: 0,
    material,
    priority,
    carve: false,
    export: true,
    visible: true,
    textureUuids: [],
    source: { index: 0, ownExport: true, ownVisible: true },
    ...overrides,
  };
}

export function makeModel(elements: readonly NormalizedElement[]): NormalizedModel {
  const normalized = elements.map((element, index) => ({
    ...element,
    source: { ...element.source, index },
  }));
  return {
    formatVersion: '5.0',
    modelFormat: 'free',
    name: 'Voxel test',
    metadata: {},
    elements: normalized,
    groups: [],
    textures: [],
    source: {
      elementCount: normalized.length,
      groupCount: 0,
      textureCount: 0,
      exportedElementCount: normalized.filter((element) => element.export).length,
    },
  };
}

export function convert(
  elements: readonly NormalizedElement[],
  options: VoxelizationOptions = {},
): VoxelizationResult {
  return voxelize(makeModel(elements), options, testMaterialResolver);
}

export function blockNameAt(result: VoxelizationResult, index: number): string {
  const paletteIndex = result.structure.primary[index];
  if (paletteIndex === undefined || paletteIndex < 0) return '-1';
  const permutation = result.structure.palette[paletteIndex];
  if (permutation === undefined) throw new Error('Missing test palette entry');
  return permutation.name;
}
