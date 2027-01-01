import { describe, expect, it } from 'vitest';
import { M2SError } from '../../src/core/diagnostics.js';
import {
  decodeNbt,
  encodeNbt,
  NbtType,
  type NbtRoot,
  type NbtTag,
} from '../../src/core/nbt/index.js';

function expectCode(operation: () => unknown, code: string): void {
  try {
    operation();
    throw new Error(`Expected ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(M2SError);
    expect((error as M2SError).code).toBe(code);
  }
}

function sampleRoot(): NbtRoot {
  return {
    name: 'root',
    value: {
      byte: { type: NbtType.Byte, value: -2 },
      short: { type: NbtType.Short, value: -1234 },
      int: { type: NbtType.Int, value: 0x01020304 },
      long: { type: NbtType.Long, value: -1234567890123n },
      float: { type: NbtType.Float, value: 1.5 },
      double: { type: NbtType.Double, value: Math.PI },
      bytes: { type: NbtType.ByteArray, value: Uint8Array.from([0, 127, 128, 255]) },
      string: { type: NbtType.String, value: 'Bedrock ✓' },
      list: {
        type: NbtType.List,
        elementType: NbtType.Int,
        value: [
          { type: NbtType.Int, value: 1 },
          { type: NbtType.Int, value: -1 },
        ],
      },
      compound: {
        type: NbtType.Compound,
        value: { nested: { type: NbtType.String, value: 'value' } },
      },
      ints: { type: NbtType.IntArray, value: Int32Array.from([1, -2, 3]) },
      longs: { type: NbtType.LongArray, value: BigInt64Array.from([1n, -2n]) },
    },
  };
}

describe('little-endian NBT codec', () => {
  it('round-trips every NBT tag family', () => {
    const root = sampleRoot();
    expect(decodeNbt(encodeNbt(root))).toEqual(root);
  });

  it('writes numeric values little-endian', () => {
    const bytes = encodeNbt({
      name: '',
      value: { v: { type: NbtType.Int, value: 0x01020304 } },
    });
    expect([...bytes.slice(7, 11)]).toEqual([4, 3, 2, 1]);
  });

  it('serializes compound keys deterministically', () => {
    const first: NbtRoot = {
      name: '',
      value: {
        b: { type: NbtType.Int, value: 2 },
        a: { type: NbtType.Int, value: 1 },
      },
    };
    const second: NbtRoot = {
      name: '',
      value: {
        a: { type: NbtType.Int, value: 1 },
        b: { type: NbtType.Int, value: 2 },
      },
    };
    expect(encodeNbt(first)).toEqual(encodeNbt(second));
  });

  it('rejects mixed list element types', () => {
    const invalid: NbtTag = {
      type: NbtType.List,
      elementType: NbtType.Int,
      value: [
        { type: NbtType.Int, value: 1 },
        { type: NbtType.String, value: 'wrong' },
      ],
    };
    expectCode(() => encodeNbt({ name: '', value: { invalid } }), 'NBT_LIST_TYPE_MISMATCH');
  });

  it('rejects invalid tags, truncation, and trailing data', () => {
    expectCode(() => decodeNbt(Uint8Array.from([99, 0, 0])), 'NBT_INVALID_TAG');
    const encoded = encodeNbt(sampleRoot());
    expectCode(() => decodeNbt(encoded.slice(0, -1)), 'NBT_UNEXPECTED_END');
    const trailing = new Uint8Array(encoded.length + 1);
    trailing.set(encoded);
    expectCode(() => decodeNbt(trailing), 'NBT_TRAILING_DATA');
  });

  it('validates collection lengths before allocation', () => {
    const malicious = Uint8Array.from([
      10, 0, 0,
      9, 1, 0, 108,
      3,
      255, 255, 255, 127,
    ]);
    expectCode(() => decodeNbt(malicious), 'NBT_LENGTH_INVALID');
  });

  it('bounds nesting depth', () => {
    let tag: NbtTag = { type: NbtType.Int, value: 1 };
    for (let index = 0; index < 70; index += 1) {
      tag = { type: NbtType.Compound, value: { nested: tag } };
    }
    expectCode(() => encodeNbt({ name: '', value: { deep: tag } }), 'LIMIT_NBT_DEPTH');
  });
});
