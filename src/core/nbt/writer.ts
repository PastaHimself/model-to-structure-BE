import { M2SError } from '../diagnostics.js';
import { LIMITS } from '../limits.js';
import { compareStrings } from '../types.js';
import { NbtType, type NbtCompound, type NbtRoot, type NbtTag } from './tags.js';

class ByteWriter {
  private buffer = new Uint8Array(1_024);
  private view = new DataView(this.buffer.buffer);
  private offset = 0;

  ensure(length: number): void {
    const required = this.offset + length;
    if (required > LIMITS.maxNbtOutputBytes) {
      throw new M2SError('LIMIT_NBT_OUTPUT', 'NBT output exceeds the configured byte limit');
    }
    if (required <= this.buffer.length) return;
    let capacity = this.buffer.length;
    while (capacity < required) capacity *= 2;
    const next = new Uint8Array(capacity);
    next.set(this.buffer);
    this.buffer = next;
    this.view = new DataView(next.buffer);
  }

  byte(value: number): void {
    this.ensure(1);
    this.view.setUint8(this.offset, value);
    this.offset += 1;
  }

  bytes(value: Uint8Array): void {
    this.ensure(value.length);
    this.buffer.set(value, this.offset);
    this.offset += value.length;
  }

  int16(value: number): void {
    this.ensure(2);
    this.view.setInt16(this.offset, value, true);
    this.offset += 2;
  }

  uint16(value: number): void {
    this.ensure(2);
    this.view.setUint16(this.offset, value, true);
    this.offset += 2;
  }

  int32(value: number): void {
    this.ensure(4);
    this.view.setInt32(this.offset, value, true);
    this.offset += 4;
  }

  float32(value: number): void {
    this.ensure(4);
    this.view.setFloat32(this.offset, value, true);
    this.offset += 4;
  }

  float64(value: number): void {
    this.ensure(8);
    this.view.setFloat64(this.offset, value, true);
    this.offset += 8;
  }

  int64(value: bigint): void {
    this.ensure(8);
    this.view.setBigInt64(this.offset, value, true);
    this.offset += 8;
  }

  string(value: string): void {
    const encoded = new TextEncoder().encode(value);
    if (encoded.length > 65_535) {
      throw new M2SError('NBT_STRING_TOO_LONG', 'NBT strings cannot exceed 65,535 UTF-8 bytes');
    }
    this.uint16(encoded.length);
    this.bytes(encoded);
  }

  result(): Uint8Array {
    return this.buffer.slice(0, this.offset);
  }
}

function integer(value: number, minimum: number, maximum: number, label: string): void {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new M2SError('NBT_NUMBER_INVALID', `${label} is outside its signed integer range`);
  }
}

function writePayload(writer: ByteWriter, tag: NbtTag, depth: number): void {
  if (depth > LIMITS.maxNbtDepth) {
    throw new M2SError('LIMIT_NBT_DEPTH', 'NBT nesting exceeds the configured depth limit');
  }
  switch (tag.type) {
    case NbtType.Byte:
      integer(tag.value, -128, 127, 'Byte tag');
      writer.byte(tag.value);
      break;
    case NbtType.Short:
      integer(tag.value, -32_768, 32_767, 'Short tag');
      writer.int16(tag.value);
      break;
    case NbtType.Int:
      integer(tag.value, -2_147_483_648, 2_147_483_647, 'Int tag');
      writer.int32(tag.value);
      break;
    case NbtType.Long:
      writer.int64(tag.value);
      break;
    case NbtType.Float:
      if (!Number.isFinite(tag.value)) throw new M2SError('NBT_NUMBER_INVALID', 'Float tag must be finite');
      writer.float32(tag.value);
      break;
    case NbtType.Double:
      if (!Number.isFinite(tag.value)) throw new M2SError('NBT_NUMBER_INVALID', 'Double tag must be finite');
      writer.float64(tag.value);
      break;
    case NbtType.ByteArray:
      writer.int32(tag.value.length);
      writer.bytes(tag.value);
      break;
    case NbtType.String:
      writer.string(tag.value);
      break;
    case NbtType.List: {
      writer.byte(tag.elementType);
      writer.int32(tag.value.length);
      if (tag.value instanceof Int32Array) {
        if (tag.elementType !== NbtType.Int) {
          throw new M2SError('NBT_LIST_TYPE_MISMATCH', 'Typed integer storage requires an int list');
        }
        for (const value of tag.value) writer.int32(value);
        break;
      }
      for (const item of tag.value) {
        if (item.type !== tag.elementType) {
          throw new M2SError('NBT_LIST_TYPE_MISMATCH', 'Every NBT list item must have the declared element type');
        }
        writePayload(writer, item, depth + 1);
      }
      break;
    }
    case NbtType.Compound:
      writeCompound(writer, tag.value, depth + 1);
      break;
    case NbtType.IntArray:
      writer.int32(tag.value.length);
      for (const value of tag.value) writer.int32(value);
      break;
    case NbtType.LongArray:
      writer.int32(tag.value.length);
      for (const value of tag.value) writer.int64(value);
      break;
  }
}

function writeCompound(writer: ByteWriter, compound: NbtCompound, depth: number): void {
  if (depth > LIMITS.maxNbtDepth) {
    throw new M2SError('LIMIT_NBT_DEPTH', 'NBT nesting exceeds the configured depth limit');
  }
  const entries = Object.entries(compound).sort(([left], [right]) => compareStrings(left, right));
  for (const [name, tag] of entries) {
    writer.byte(tag.type);
    writer.string(name);
    writePayload(writer, tag, depth);
  }
  writer.byte(NbtType.End);
}

export function encodeNbt(root: NbtRoot): Uint8Array {
  const writer = new ByteWriter();
  writer.byte(NbtType.Compound);
  writer.string(root.name);
  writeCompound(writer, root.value, 0);
  return writer.result();
}
