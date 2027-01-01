import nbt from 'prismarine-nbt';
import { describe, expect, it } from 'vitest';
import { BLOCK_PERMUTATION_VERSION, encodeStructure, type StructureData } from '../../src/core/structure/index.js';

function fixture(): StructureData {
  const primary = new Int32Array(24);
  const secondary = new Int32Array(24);
  primary.fill(-1);
  secondary.fill(-1);
  primary[1] = 0;
  primary[4] = 1;
  primary[12] = 0;
  return {
    formatVersion: 1,
    size: [2, 3, 4],
    primary,
    secondary,
    palette: [
      {
        name: 'minecraft:oak_log',
        states: { pillar_axis: 'y' },
        version: BLOCK_PERMUTATION_VERSION,
      },
      { name: 'minecraft:stone', states: {}, version: BLOCK_PERMUTATION_VERSION },
    ],
    entities: [],
    blockPositionData: {},
    worldOrigin: [0, 0, 0],
  };
}

describe('prismarine-nbt compatibility', () => {
  it('independently decodes writer output as little-endian NBT', async () => {
    const bytes = encodeStructure(fixture());
    const { parsed, type, metadata } = await nbt.parse(Buffer.from(bytes), 'little');
    expect(type).toBe('little');
    expect(parsed.name).toBe('');
    expect(metadata.size).toBe(bytes.length);
    expect(parsed.value).toMatchObject({
      format_version: { type: 'int', value: 1 },
      size: { type: 'list' },
      structure: { type: 'compound' },
      structure_world_origin: { type: 'list' },
    });
    expect(JSON.stringify(parsed)).toContain('minecraft:oak_log');
    expect(JSON.stringify(parsed)).toContain('pillar_axis');
  });
});
