import {
  BLOCK_PERMUTATION_VERSION,
  encodeStructure,
  type BlockPermutation,
  type StructureData,
} from '../../src/core/structure/index.js';

export function previewBlock(name: string, states: BlockPermutation['states'] = {}): BlockPermutation {
  return { name, states, version: BLOCK_PERMUTATION_VERSION };
}

/**
 * Eight positions exercise every preview case. The returned structure is encoded
 * before use; tests independently decode those bytes before comparing previews.
 */
export function makePreviewFixture(): StructureData {
  const primary = new Int32Array(8);
  const secondary = new Int32Array(8);
  primary.fill(-1);
  secondary.fill(-1);
  // Z-fastest indices for size [2, 2, 2]:
  // 0=(0,0,0), 1=(0,0,1), 2=(0,1,0), 3=(0,1,1),
  // 4=(1,0,0), 5=(1,0,1), 6=(1,1,0), 7=(1,1,1).
  primary[0] = 0; // stone
  primary[2] = 1; // oak log
  primary[3] = 3; // custom block
  primary[4] = 2; // leaves
  primary[5] = 4; // explicit air, not untouched -1
  primary[7] = 0; // stone with a differing secondary log
  secondary[6] = 0; // secondary-only stone
  secondary[7] = 1; // cross-layer conflict
  return {
    formatVersion: 1,
    size: [2, 2, 2],
    primary,
    secondary,
    palette: [
      previewBlock('minecraft:stone'),
      previewBlock('minecraft:oak_log', { pillar_axis: 'y' }),
      previewBlock('minecraft:oak_leaves', { persistent_bit: false, update_bit: false }),
      previewBlock('example:custom', { tint: 'blue' }),
      previewBlock('minecraft:air'),
    ],
    entities: [],
    blockPositionData: {},
    worldOrigin: [10, 20, 30],
  };
}

export function makePreviewFixtureBytes(): Uint8Array {
  return encodeStructure(makePreviewFixture());
}
