import { M2SError } from '../diagnostics.js';
import { LIMITS } from '../limits.js';
import {
  isNbtTagType,
  NbtType,
  type DecodeNbtOptions,
  type NbtCompound,
  type NbtRoot,
  type NbtTag,
  type NbtTagType,
} from './tags.js';

const END_TAG: number = NbtType.End;
const COMPOUND_TAG: number = NbtType.Compound;

class ByteReader {
  private readonly view: DataView;
  private offset = 0;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  get position(): number {
    return this.offset;
  }

  require(length: number): void {
    if (length < 0 || this.remaining < length) {
      throw new M2SError('NBT_UNEXPECTED_END', 'NBT input ended before a complete tag could be read');
    }
  }

  byte(): number {
    this.require(1);
    const value = this.view.getUint8(this.offset);
    this.offset += 1;
    return value;
  }

  readBytes(length: number): Uint8Array {
    this.require(length);
    const value = this.bytes.slice(this.offset, this.offset + length);
    this.offset += length;
    return value;
  }

  int16(): number {
    this.require(2);
    const value = this.view.getInt16(this.offset, true);
    this.offset += 2;
    return value;
  }

  uint16(): number {
    this.require(2);
    const value = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return value;
  }

  int32(): number {
    this.require(4);
    const value = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return value;
  }

  float32(): number {
    this.require(4);
    const value = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    return value;
  }

  float64(): number {
    this.require(8);
    const value = this.view.getFloat64(this.offset, true);
    this.offset += 8;
    return value;
  }

  int64(): bigint {
    this.require(8);
    const value = this.view.getBigInt64(this.offset, true);
    this.offset += 8;
    return value;
  }

  string(): string {
    const length = this.uint16();
    const bytes = this.readBytes(length);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (error) {
      throw new M2SError('NBT_STRING_INVALID', 'NBT string is not valid UTF-8', {}, { cause: error });
    }
  }
}

function minimumPayloadSize(type: NbtTagType): number {
  switch (type) {
    case NbtType.End: return 0;
    case NbtType.Byte: return 1;
    case NbtType.Short: return 2;
    case NbtType.Int: return 4;
    case NbtType.Long: return 8;
    case NbtType.Float: return 4;
    case NbtType.Double: return 8;
    case NbtType.ByteArray: return 4;
    case NbtType.String: return 2;
    case NbtType.List: return 5;
    case NbtType.Compound: return 1;
    case NbtType.IntArray: return 4;
    case NbtType.LongArray: return 4;
  }
}

function readLength(reader: ByteReader, minimumItemSize: number): number {
  const length = reader.int32();
  if (length < 0 || (minimumItemSize > 0 && length > Math.floor(reader.remaining / minimumItemSize))) {
    throw new M2SError('NBT_LENGTH_INVALID', 'NBT collection length is negative or exceeds remaining input');
  }
  if (length > LIMITS.maxNbtCollectionItems) {
    throw new M2SError('LIMIT_NBT_COLLECTION', 'NBT collection exceeds the configured item limit');
  }
  return length;
}

function readPayload(reader: ByteReader, type: NbtTagType, depth: number, options: DecodeNbtOptions): NbtTag {
  if (depth > LIMITS.maxNbtDepth) {
    throw new M2SError('LIMIT_NBT_DEPTH', 'NBT nesting exceeds the configured depth limit');
  }
  switch (type) {
    case NbtType.Byte: return { type, value: reader.byte() << 24 >> 24 };
    case NbtType.Short: return { type, value: reader.int16() };
    case NbtType.Int: return { type, value: reader.int32() };
    case NbtType.Long: return { type, value: reader.int64() };
    case NbtType.Float: {
      const value = reader.float32();
      if (!Number.isFinite(value)) throw new M2SError('NBT_NUMBER_INVALID', 'Float tag must be finite');
      return { type, value };
    }
    case NbtType.Double: {
      const value = reader.float64();
      if (!Number.isFinite(value)) throw new M2SError('NBT_NUMBER_INVALID', 'Double tag must be finite');
      return { type, value };
    }
    case NbtType.ByteArray: {
      const length = readLength(reader, 1);
      return { type, value: reader.readBytes(length) };
    }
    case NbtType.String: return { type, value: reader.string() };
    case NbtType.List: {
      const elementType = reader.byte();
      if (!isNbtTagType(elementType)) {
        throw new M2SError('NBT_INVALID_TAG', 'NBT list has an invalid element type');
      }
      const length = readLength(reader, minimumPayloadSize(elementType));
      if (elementType === END_TAG && length !== 0) {
        throw new M2SError('NBT_LENGTH_INVALID', 'An end-typed NBT list must be empty');
      }
      if (elementType === NbtType.Int) {
        if (options.typedIntLists === true) {
          const values = new Int32Array(length);
          for (let index = 0; index < length; index += 1) values[index] = reader.int32();
          return { type, elementType, value: values };
        }
        const values: NbtTag[] = [];
        for (let index = 0; index < length; index += 1) {
          values.push(readPayload(reader, NbtType.Int, depth + 1, options));
        }
        return { type, elementType, value: values };
      }
      const values: NbtTag[] = [];
      for (let index = 0; index < length; index += 1) {
        values.push(readPayload(reader, elementType, depth + 1, options));
      }
      return { type, elementType, value: values };
    }
    case NbtType.Compound:
      return { type, value: readCompound(reader, depth + 1, options) };
    case NbtType.IntArray: {
      const length = readLength(reader, 4);
      const values = new Int32Array(length);
      for (let index = 0; index < length; index += 1) values[index] = reader.int32();
      return { type, value: values };
    }
    case NbtType.LongArray: {
      const length = readLength(reader, 8);
      const values = new BigInt64Array(length);
      for (let index = 0; index < length; index += 1) values[index] = reader.int64();
      return { type, value: values };
    }
    case NbtType.End:
      throw new M2SError('NBT_INVALID_TAG', 'TAG_End is only valid as a compound terminator');
  }
}

function readCompound(reader: ByteReader, depth: number, options: DecodeNbtOptions): NbtCompound {
  if (depth > LIMITS.maxNbtDepth) {
    throw new M2SError('LIMIT_NBT_DEPTH', 'NBT nesting exceeds the configured depth limit');
  }
  const result: Record<string, NbtTag> = {};
  for (;;) {
    const type = reader.byte();
    if (type === END_TAG) return result;
    if (!isNbtTagType(type)) throw new M2SError('NBT_INVALID_TAG', `Unknown NBT tag type ${type}`);
    const name = reader.string();
    if (Object.prototype.hasOwnProperty.call(result, name)) {
      throw new M2SError('NBT_DUPLICATE_KEY', `Duplicate NBT compound key: ${name}`);
    }
    const value = readPayload(reader, type, depth, options);
    Object.defineProperty(result, name, { value, enumerable: true, configurable: true, writable: true });
  }
}

export function decodeNbt(bytes: Uint8Array, options: DecodeNbtOptions = {}): NbtRoot {
  const reader = new ByteReader(bytes);
  const rootType = reader.byte();
  if (!isNbtTagType(rootType)) throw new M2SError('NBT_INVALID_TAG', `Unknown NBT root tag type ${rootType}`);
  if (rootType !== COMPOUND_TAG) throw new M2SError('NBT_ROOT_INVALID', 'NBT root must be a compound');
  const name = reader.string();
  const value = readCompound(reader, 0, options);
  if (reader.remaining !== 0) {
    throw new M2SError('NBT_TRAILING_DATA', `NBT input has ${reader.remaining} unexpected trailing bytes at offset ${reader.position}`);
  }
  return { name, value };
}
