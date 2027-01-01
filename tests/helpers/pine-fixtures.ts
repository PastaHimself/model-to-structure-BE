import { readFileSync } from 'node:fs';
import { M2SError } from '../../src/core/diagnostics.js';
import { parseBbmodel } from '../../src/core/importer/index.js';
import type { NormalizedElement, NormalizedModel } from '../../src/core/model.js';
import { BLOCK_PERMUTATION_VERSION, type BlockPermutation } from '../../src/core/structure/index.js';
import type { MaterialResolver } from '../../src/core/voxelization.js';

const oak: Readonly<Record<string, BlockPermutation>> = {
  trunk: { name: 'minecraft:oak_log', states: { pillar_axis: 'y' }, version: BLOCK_PERMUTATION_VERSION },
  canopy: { name: 'minecraft:oak_leaves', states: { persistent_bit: false, update_bit: false }, version: BLOCK_PERMUTATION_VERSION },
};

const spruce: Readonly<Record<string, BlockPermutation>> = {
  trunk: { name: 'minecraft:spruce_log', states: { pillar_axis: 'y' }, version: BLOCK_PERMUTATION_VERSION },
  canopy: { name: 'minecraft:spruce_leaves', states: { persistent_bit: false, update_bit: false }, version: BLOCK_PERMUTATION_VERSION },
};

export function pineRole(element: NormalizedElement, model: NormalizedModel): string {
  if (element.material !== undefined) return element.material;
  for (let index = element.groupUuids.length - 1; index >= 0; index -= 1) {
    const uuid = element.groupUuids[index];
    const group = model.groups.find((candidate) => candidate.uuid === uuid);
    if (group?.material !== undefined) return group.material;
  }
  throw new M2SError('TEST_MATERIAL_UNRESOLVED', `No test material for ${element.uuid}`, {
    elementUuid: element.uuid,
    groupPath: element.groupPath,
  });
}

function resolverFor(blocks: Readonly<Record<string, BlockPermutation>>): MaterialResolver {
  return (element, model) => {
    const role = pineRole(element, model);
    const permutation = blocks[role];
    if (permutation === undefined) {
      throw new M2SError('TEST_MATERIAL_UNRESOLVED', `Unknown test material ${role}`, {
        elementUuid: element.uuid,
        groupPath: element.groupPath,
      });
    }
    return { permutation, role };
  };
}

export const pineMaterialResolver = resolverFor(oak);
export const spruceMaterialResolver = resolverFor(spruce);

export function readPineInput(): unknown {
  return parseBbmodel(readFileSync(new URL('../../examples/models/pine_01.bbmodel', import.meta.url), 'utf8'));
}
