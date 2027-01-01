import { readFileSync } from 'node:fs';
import nbt from 'prismarine-nbt';
import { describe, expect, it } from 'vitest';
import {
  decodeStructure,
  encodeStructure,
  permutationKey,
  type StructureData,
} from '../../src/core/structure/index.js';

const fixtureBytes = new Uint8Array(readFileSync(new URL('../fixtures/house1.mcstructure', import.meta.url)));

function canonicalLayer(structure: StructureData, layer: Int32Array): string[] {
  return [...layer].map((index) => {
    if (index === -1) return '-1';
    const permutation = structure.palette[index];
    if (permutation === undefined) throw new Error('Invalid fixture palette index');
    return permutationKey(permutation);
  });
}

describe('Microsoft MIT structure fixture', () => {
  it('decodes a real version-1 structure and preserves semantics through re-encoding', () => {
    const original = decodeStructure(fixtureBytes);
    expect(original.formatVersion).toBe(1);
    expect(original.size).toEqual([6, 6, 4]);
    expect(original.palette).toHaveLength(14);
    expect(original.primary).toHaveLength(144);
    expect(original.secondary).toHaveLength(144);
    expect(original.entities).toHaveLength(0);
    expect(original.worldOrigin).toEqual([26, 67, 4]);
    expect(Object.keys(original.blockPositionData)).toHaveLength(4);

    const roundTrip = decodeStructure(encodeStructure(original));
    expect(roundTrip.size).toEqual(original.size);
    expect(roundTrip.worldOrigin).toEqual(original.worldOrigin);
    expect(roundTrip.blockPositionData).toEqual(original.blockPositionData);
    expect(canonicalLayer(roundTrip, roundTrip.primary)).toEqual(canonicalLayer(original, original.primary));
    expect(canonicalLayer(roundTrip, roundTrip.secondary)).toEqual(canonicalLayer(original, original.secondary));
  });

  it('is also accepted by the independent prismarine decoder', async () => {
    const { parsed, type, metadata } = await nbt.parse(Buffer.from(fixtureBytes), 'little');
    expect(type).toBe('little');
    expect(metadata.size).toBe(fixtureBytes.length);
    expect(parsed.value).toMatchObject({ format_version: { type: 'int', value: 1 } });
  });
});
