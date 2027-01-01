export const NbtType = Object.freeze({
  End: 0,
  Byte: 1,
  Short: 2,
  Int: 3,
  Long: 4,
  Float: 5,
  Double: 6,
  ByteArray: 7,
  String: 8,
  List: 9,
  Compound: 10,
  IntArray: 11,
  LongArray: 12,
} as const);

export type NbtTagType = (typeof NbtType)[keyof typeof NbtType];
export type NbtCompound = Record<string, NbtTag>;

export interface NbtRoot {
  readonly name: string;
  value: NbtCompound;
}

export interface NbtListTag {
  readonly type: typeof NbtType.List;
  readonly elementType: Exclude<NbtTagType, typeof NbtType.Int>;
  value: readonly NbtTag[];
}

export interface NbtIntListTag {
  readonly type: typeof NbtType.List;
  readonly elementType: typeof NbtType.Int;
  value: readonly NbtTag[] | Int32Array;
}

export type NbtTag =
  | { readonly type: typeof NbtType.Byte; value: number }
  | { readonly type: typeof NbtType.Short; value: number }
  | { readonly type: typeof NbtType.Int; value: number }
  | { readonly type: typeof NbtType.Long; value: bigint }
  | { readonly type: typeof NbtType.Float; value: number }
  | { readonly type: typeof NbtType.Double; value: number }
  | { readonly type: typeof NbtType.ByteArray; value: Uint8Array }
  | { readonly type: typeof NbtType.String; value: string }
  | NbtListTag
  | NbtIntListTag
  | { readonly type: typeof NbtType.Compound; value: NbtCompound }
  | { readonly type: typeof NbtType.IntArray; value: Int32Array }
  | { readonly type: typeof NbtType.LongArray; value: BigInt64Array };

export interface DecodeNbtOptions {
  readonly typedIntLists?: boolean;
}

const MIN_TAG_TYPE: number = NbtType.End;
const MAX_TAG_TYPE: number = NbtType.LongArray;

export function isNbtTagType(value: number): value is NbtTagType {
  return Number.isInteger(value) && value >= MIN_TAG_TYPE && value <= MAX_TAG_TYPE;
}
