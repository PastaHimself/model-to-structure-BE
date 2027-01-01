import { describe, expect, it } from 'vitest';
import { M2SError } from '../../src/core/diagnostics.js';
import { decodeNbt, encodeNbt, NbtType, type NbtCompound, type NbtTag } from '../../src/core/nbt/index.js';
import {
  BLOCK_PERMUTATION_VERSION,
  decodeStructure,
  encodeStructure,
  indexForPosition,
  type BlockPermutation,
  type StructureData,
} from '../../src/core/structure/index.js';

function expectCode(operation: () => unknown, code: string): void {
  try {
    operation();
    throw new Error(`Expected ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(M2SError);
    expect((error as M2SError).code).toBe(code);
  }
}

function block(name: string, states: BlockPermutation['states'] = {}): BlockPermutation {
  return { name, states, version: BLOCK_PERMUTATION_VERSION };
}

function fixture(): StructureData {
  const primary = new Int32Array(24);
  const secondary = new Int32Array(24);
  primary.fill(-1);
  secondary.fill(-1);
  primary[1] = 1;
  primary[4] = 0;
  primary[12] = 3;
  primary[0] = 2;
  return {
    formatVersion: 1,
    size: [2, 3, 4],
    primary,
    secondary,
    palette: [
      block('minecraft:stone'),
      block('minecraft:oak_log', { pillar_axis: 'y' }),
      block('minecraft:stone'),
      block('minecraft:oak_log', { pillar_axis: 'x' }),
    ],
    entities: [],
    blockPositionData: {},
    worldOrigin: [0, 0, 0],
  };
}

function required(compound: NbtCompound, key: string): NbtTag {
  const tag = compound[key];
  if (tag === undefined) throw new Error(`Missing ${key}`);
  return tag;
}

function compound(tag: NbtTag): NbtCompound {
  if (tag.type !== NbtType.Compound) throw new Error('Expected compound');
  return tag.value;
}

describe('mcstructure version 1', () => {
  it('uses Z-fastest, then Y, then X indexing', () => {
    expect(indexForPosition([2, 3, 4], 0, 0, 1)).toBe(1);
    expect(indexForPosition([2, 3, 4], 0, 1, 0)).toBe(4);
    expect(indexForPosition([2, 3, 4], 1, 0, 0)).toBe(12);
  });

  it('writes and independently reads the required hierarchy and fixture positions', () => {
    const bytes = encodeStructure(fixture());
    expect(bytes[0]).toBe(NbtType.Compound);
    expect(bytes[0]).not.toBe('{'.charCodeAt(0));

    const root = decodeNbt(bytes);
    expect(root.name).toBe('');
    expect(required(root.value, 'format_version')).toMatchObject({ type: NbtType.Int, value: 1 });
    expect(required(root.value, 'size')).toMatchObject({ type: NbtType.List, elementType: NbtType.Int });
    expect(required(root.value, 'structure_world_origin')).toMatchObject({
      type: NbtType.List,
      elementType: NbtType.Int,
    });

    const structure = compound(required(root.value, 'structure'));
    const indices = required(structure, 'block_indices');
    expect(indices.type).toBe(NbtType.List);
    if (indices.type !== NbtType.List || indices.elementType !== NbtType.List || indices.value instanceof Int32Array) {
      throw new Error('Expected a list of layer lists');
    }
    expect(indices.elementType).toBe(NbtType.List);
    expect(indices.value).toHaveLength(2);
    for (const layer of indices.value) {
      expect(layer).toMatchObject({ type: NbtType.List, elementType: NbtType.Int });
      if (layer.type !== NbtType.List) throw new Error('Expected layer list');
      expect(layer.value).toHaveLength(24);
    }
    expect(required(structure, 'entities').type).toBe(NbtType.List);
    const palette = compound(required(structure, 'palette'));
    const defaultPalette = compound(required(palette, 'default'));
    expect(required(defaultPalette, 'block_palette').type).toBe(NbtType.List);
    expect(required(defaultPalette, 'block_position_data').type).toBe(NbtType.Compound);

    const decoded = decodeStructure(bytes);
    expect(decoded.size).toEqual([2, 3, 4]);
    expect(decoded.primary).toHaveLength(24);
    expect(decoded.secondary).toHaveLength(24);
    expect([...decoded.secondary].every((value) => value === -1)).toBe(true);
    expect(decoded.primary[2]).toBe(-1);
    expect(decoded.palette).toHaveLength(3);

    const at = (index: number): BlockPermutation => {
      const paletteIndex = decoded.primary[index];
      if (paletteIndex === undefined || paletteIndex < 0) throw new Error('Expected occupied position');
      const permutation = decoded.palette[paletteIndex];
      if (permutation === undefined) throw new Error('Expected palette entry');
      return permutation;
    };
    expect(at(1)).toMatchObject({ name: 'minecraft:oak_log', states: { pillar_axis: 'y' } });
    expect(at(4)).toMatchObject({ name: 'minecraft:stone', states: {} });
    expect(at(12)).toMatchObject({ name: 'minecraft:oak_log', states: { pillar_axis: 'x' } });
  });

  it('deduplicates identical permutations but preserves distinct states deterministically', () => {
    const first = encodeStructure(fixture());
    const second = encodeStructure(fixture());
    expect(first).toEqual(second);
    const decoded = decodeStructure(first);
    expect(decoded.palette.map((entry) => entry.name)).toEqual([
      'minecraft:oak_log',
      'minecraft:oak_log',
      'minecraft:stone',
    ]);
    expect(decoded.palette[0]?.states).toEqual({ pillar_axis: 'x' });
    expect(decoded.palette[1]?.states).toEqual({ pillar_axis: 'y' });
  });

  it('validates dimensions, layer lengths, and palette references', () => {
    const badSize = fixture();
    badSize.size = [0, 3, 4];
    expectCode(() => encodeStructure(badSize), 'STRUCTURE_SIZE_INVALID');

    const excessive = fixture();
    excessive.size = [65, 3, 4];
    expectCode(() => encodeStructure(excessive), 'LIMIT_STRUCTURE_DIMENSION');

    const shortLayer = fixture();
    shortLayer.primary = new Int32Array(23);
    expectCode(() => encodeStructure(shortLayer), 'STRUCTURE_LAYER_LENGTH');

    const badIndex = fixture();
    badIndex.primary[0] = 99;
    expectCode(() => encodeStructure(badIndex), 'STRUCTURE_INDEX_INVALID');

    const badSecondary = fixture();
    badSecondary.secondary[0] = -2;
    expectCode(() => encodeStructure(badSecondary), 'STRUCTURE_INDEX_INVALID');
  });

  it('rejects malformed binary and unexpected trailing bytes', () => {
    expectCode(() => decodeStructure(Uint8Array.from([10, 0])), 'NBT_UNEXPECTED_END');
    const bytes = encodeStructure(fixture());
    const trailing = new Uint8Array(bytes.length + 1);
    trailing.set(bytes);
    expectCode(() => decodeStructure(trailing), 'NBT_TRAILING_DATA');
  });

  it('rejects unsupported structure versions and incorrect required tag types', () => {
    const root = decodeNbt(encodeStructure(fixture()));
    const version = required(root.value, 'format_version');
    if (version.type !== NbtType.Int) throw new Error('Expected int');
    version.value = 2;
    expectCode(() => decodeStructure(encodeNbt(root)), 'STRUCTURE_FORMAT_UNSUPPORTED');

    const wrongType = decodeNbt(encodeStructure(fixture()));
    wrongType.value.size = { type: NbtType.Int, value: 3 };
    expectCode(() => decodeStructure(encodeNbt(wrongType)), 'STRUCTURE_TAG_INVALID');
  });

  it('rejects an incorrect layer count', () => {
    const root = decodeNbt(encodeStructure(fixture()));
    const structure = compound(required(root.value, 'structure'));
    const indices = required(structure, 'block_indices');
    if (indices.type !== NbtType.List) throw new Error('Expected list');
    indices.value = indices.value.slice(0, 1);
    expectCode(() => decodeStructure(encodeNbt(root)), 'STRUCTURE_LAYER_COUNT');
  });
});
