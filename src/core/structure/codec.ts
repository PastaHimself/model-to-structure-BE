import { M2SError } from '../diagnostics.js';
import { LIMITS } from '../limits.js';
import {
  decodeNbt,
  encodeNbt,
  NbtType,
  type NbtCompound,
  type NbtRoot,
  type NbtTag,
} from '../nbt/index.js';
import { compareStrings, type Vec3 } from '../types.js';
import { normalizePalette, validatePermutation } from './palette.js';
import {
  STRUCTURE_FORMAT_VERSION,
  type BlockPermutation,
  type BlockStateValue,
  type StructureData,
} from './types.js';

export function validateSize(size: readonly number[]): number {
  if (size.length !== 3 || size.some((value) => !Number.isInteger(value) || value <= 0)) {
    throw new M2SError('STRUCTURE_SIZE_INVALID', 'Structure dimensions must be three positive integers');
  }
  const x = size[0];
  const y = size[1];
  const z = size[2];
  if (x === undefined || y === undefined || z === undefined) {
    throw new M2SError('STRUCTURE_SIZE_INVALID', 'Structure dimensions must be three positive integers');
  }
  if (x > LIMITS.maxStructureX || y > LIMITS.maxStructureY || z > LIMITS.maxStructureZ) {
    throw new M2SError('LIMIT_STRUCTURE_DIMENSION', 'Structure dimensions exceed the configured axis limits');
  }
  const volume = x * y * z;
  if (!Number.isSafeInteger(volume) || volume > LIMITS.maxStructureVolume) {
    throw new M2SError('LIMIT_STRUCTURE_VOLUME', 'Structure volume exceeds the configured allocation limit');
  }
  return volume;
}

export function indexForPosition(size: Vec3, x: number, y: number, z: number): number {
  const [sizeX, sizeY, sizeZ] = size;
  if (![sizeX, sizeY, sizeZ, x, y, z].every(Number.isInteger)) {
    throw new M2SError('STRUCTURE_POSITION_INVALID', 'Structure positions and dimensions must be integers');
  }
  if (x < 0 || y < 0 || z < 0 || x >= sizeX || y >= sizeY || z >= sizeZ) {
    throw new M2SError('STRUCTURE_POSITION_INVALID', `Position ${x},${y},${z} is outside ${sizeX},${sizeY},${sizeZ}`);
  }
  return (x * sizeY + y) * sizeZ + z;
}

function validateLayer(layer: Int32Array, volume: number, paletteLength: number): void {
  if (layer.length !== volume) {
    throw new M2SError('STRUCTURE_LAYER_LENGTH', `Block layer has ${layer.length} entries; expected ${volume}`);
  }
  for (const index of layer) {
    if (!Number.isInteger(index) || index < -1 || index >= paletteLength) {
      throw new M2SError('STRUCTURE_INDEX_INVALID', `Block palette index ${index} is invalid for ${paletteLength} entries`);
    }
  }
}

function validateWorldOrigin(origin: readonly number[]): void {
  if (origin.length !== 3 || !origin.every(Number.isInteger)) {
    throw new M2SError('STRUCTURE_ORIGIN_INVALID', 'structure_world_origin must contain three integers');
  }
}

function validatePositionData(data: NbtCompound, volume: number): void {
  for (const [key, value] of Object.entries(data)) {
    if (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= volume || value.type !== NbtType.Compound) {
      throw new M2SError('STRUCTURE_POSITION_DATA_INVALID', `Invalid block_position_data entry ${key}`);
    }
  }
}

export function validateStructure(data: StructureData): number {
  if (data.formatVersion !== STRUCTURE_FORMAT_VERSION) {
    throw new M2SError('STRUCTURE_FORMAT_UNSUPPORTED', `Unsupported structure format ${String(data.formatVersion)}`);
  }
  const volume = validateSize(data.size);
  validateWorldOrigin(data.worldOrigin);
  validatePositionData(data.blockPositionData, volume);
  for (const permutation of data.palette) validatePermutation(permutation);
  validateLayer(data.primary, volume, data.palette.length);
  validateLayer(data.secondary, volume, data.palette.length);
  return volume;
}

function intList(values: readonly number[]): NbtTag {
  return {
    type: NbtType.List,
    elementType: NbtType.Int,
    value: values.map((value) => ({ type: NbtType.Int, value })),
  };
}

function typedIntList(values: Int32Array): NbtTag {
  return { type: NbtType.List, elementType: NbtType.Int, value: values };
}

function compound(value: NbtCompound): NbtTag {
  return { type: NbtType.Compound, value };
}

function permutationTag(permutation: BlockPermutation): NbtTag {
  const states: Record<string, NbtTag> = {};
  for (const [key, value] of Object.entries(permutation.states).sort(([left], [right]) => compareStrings(left, right))) {
    if (typeof value === 'boolean') states[key] = { type: NbtType.Byte, value: value ? 1 : 0 };
    else if (typeof value === 'number') states[key] = { type: NbtType.Int, value };
    else states[key] = { type: NbtType.String, value };
  }
  return compound({
    name: { type: NbtType.String, value: permutation.name },
    states: compound(states),
    version: { type: NbtType.Int, value: permutation.version },
  });
}

function structureRoot(
  data: StructureData,
  palette: readonly BlockPermutation[],
  primary: Int32Array,
  secondary: Int32Array,
): NbtRoot {
  const blockPalette: NbtTag = {
    type: NbtType.List,
    elementType: NbtType.Compound,
    value: palette.map(permutationTag),
  };
  const entities: NbtTag = {
    type: NbtType.List,
    elementType: NbtType.Compound,
    value: data.entities.map((entity) => compound(entity)),
  };
  return {
    name: '',
    value: {
      format_version: { type: NbtType.Int, value: STRUCTURE_FORMAT_VERSION },
      size: intList(data.size),
      structure: compound({
        block_indices: {
          type: NbtType.List,
          elementType: NbtType.List,
          value: [typedIntList(primary), typedIntList(secondary)],
        },
        entities,
        palette: compound({
          default: compound({
            block_palette: blockPalette,
            block_position_data: compound(data.blockPositionData),
          }),
        }),
      }),
      structure_world_origin: intList(data.worldOrigin),
    },
  };
}

function remapLayer(layer: Int32Array, remap: Int32Array, identity: boolean): Int32Array {
  if (identity) return layer;
  const result = new Int32Array(layer.length);
  for (let index = 0; index < layer.length; index += 1) {
    const value = layer[index];
    if (value === undefined) throw new M2SError('INTERNAL_ERROR', 'Block layer entry is missing');
    result[index] = value < 0 ? -1 : remap[value] ?? -2;
  }
  return result;
}

export function encodeStructure(data: StructureData): Uint8Array {
  validateStructure(data);
  const normalized = normalizePalette(data.palette);
  const primary = remapLayer(data.primary, normalized.remap, normalized.identity);
  const secondary = remapLayer(data.secondary, normalized.remap, normalized.identity);
  for (const layer of [primary, secondary]) {
    for (const index of layer) {
      if (index < -1 || index >= normalized.palette.length) {
        throw new M2SError('STRUCTURE_INDEX_INVALID', 'Palette remapping produced an invalid index');
      }
    }
  }
  return encodeNbt(structureRoot(data, normalized.palette, primary, secondary));
}

function required(compoundValue: NbtCompound, key: string): NbtTag {
  const tag = compoundValue[key];
  if (tag === undefined) throw new M2SError('STRUCTURE_TAG_INVALID', `Required structure tag ${key} is missing`);
  return tag;
}

function asCompound(tag: NbtTag, label: string): NbtCompound {
  if (tag.type !== NbtType.Compound) throw new M2SError('STRUCTURE_TAG_INVALID', `${label} must be a compound`);
  return tag.value;
}

function asIntList(tag: NbtTag, label: string): Int32Array {
  if (tag.type !== NbtType.List || tag.elementType !== NbtType.Int) {
    throw new M2SError('STRUCTURE_TAG_INVALID', `${label} must be a list of int tags`);
  }
  if (tag.value instanceof Int32Array) return tag.value;
  return Int32Array.from(tag.value.map((item) => {
    if (item.type !== NbtType.Int) throw new M2SError('STRUCTURE_TAG_INVALID', `${label} contains a non-int tag`);
    return item.value;
  }));
}

function asList(tag: NbtTag, elementType: typeof NbtType.List | typeof NbtType.Compound, label: string): readonly NbtTag[] {
  if (tag.type !== NbtType.List || tag.elementType !== elementType || tag.value instanceof Int32Array) {
    throw new M2SError('STRUCTURE_TAG_INVALID', `${label} has an incorrect list type`);
  }
  return tag.value;
}

function vec3(values: Int32Array, label: string): Vec3 {
  const [x, y, z] = values;
  if (values.length !== 3 || x === undefined || y === undefined || z === undefined) {
    throw new M2SError('STRUCTURE_TAG_INVALID', `${label} must contain exactly three integers`);
  }
  return [x, y, z];
}

function parseState(tag: NbtTag, block: string, key: string): BlockStateValue {
  if (tag.type === NbtType.String) return tag.value;
  if (tag.type === NbtType.Int) return tag.value;
  if (tag.type === NbtType.Byte && (tag.value === 0 || tag.value === 1)) return tag.value === 1;
  throw new M2SError('STRUCTURE_STATE_INVALID', `Invalid state ${block} ${key}`);
}

function parsePermutation(tag: NbtTag): BlockPermutation {
  const value = asCompound(tag, 'block_palette entry');
  const name = required(value, 'name');
  const version = required(value, 'version');
  if (name.type !== NbtType.String || version.type !== NbtType.Int) {
    throw new M2SError('STRUCTURE_TAG_INVALID', 'Block permutation name/version has an incorrect type');
  }
  const statesValue = asCompound(required(value, 'states'), 'Block permutation states');
  const states: Record<string, BlockStateValue> = {};
  for (const [key, state] of Object.entries(statesValue)) states[key] = parseState(state, name.value, key);
  const permutation = { name: name.value, states, version: version.value };
  validatePermutation(permutation);
  return permutation;
}

function parseCompoundList(tag: NbtTag, label: string): readonly NbtCompound[] {
  if (tag.type !== NbtType.List) throw new M2SError('STRUCTURE_TAG_INVALID', `${label} must be a list`);
  if (tag.value instanceof Int32Array) throw new M2SError('STRUCTURE_TAG_INVALID', `${label} must contain compounds`);
  if (tag.elementType === NbtType.End && tag.value.length === 0) return [];
  return asList(tag, NbtType.Compound, label).map((item) => asCompound(item, label));
}

function structureFromRoot(root: NbtRoot): StructureData {
  if (Object.prototype.hasOwnProperty.call(root.value, 'compression')) {
    throw new M2SError('STRUCTURE_COMPRESSION_UNSUPPORTED', 'Compressed structure version 2 is not supported');
  }
  const format = required(root.value, 'format_version');
  if (format.type !== NbtType.Int) throw new M2SError('STRUCTURE_TAG_INVALID', 'format_version must be an int');
  if (format.value !== STRUCTURE_FORMAT_VERSION) {
    throw new M2SError('STRUCTURE_FORMAT_UNSUPPORTED', `Unsupported structure format ${format.value}`);
  }
  const size = vec3(asIntList(required(root.value, 'size'), 'size'), 'size');
  const volume = validateSize(size);
  const worldOrigin = vec3(
    asIntList(required(root.value, 'structure_world_origin'), 'structure_world_origin'),
    'structure_world_origin',
  );
  const structure = asCompound(required(root.value, 'structure'), 'structure');
  const indices = required(structure, 'block_indices');
  const layers = asList(indices, NbtType.List, 'block_indices');
  if (layers.length !== 2) {
    throw new M2SError('STRUCTURE_LAYER_COUNT', `Version 1 requires two block layers; found ${layers.length}`);
  }
  const primary = asIntList(layers[0] as NbtTag, 'primary block layer');
  const secondary = asIntList(layers[1] as NbtTag, 'secondary block layer');
  if (primary.length !== volume || secondary.length !== volume) {
    throw new M2SError('STRUCTURE_LAYER_LENGTH', 'Block layer length does not match structure volume');
  }
  const entities = parseCompoundList(required(structure, 'entities'), 'entities');
  const palette = asCompound(required(structure, 'palette'), 'palette');
  const defaultPalette = asCompound(required(palette, 'default'), 'default palette');
  const blockPalette = required(defaultPalette, 'block_palette');
  if (blockPalette.type !== NbtType.List || blockPalette.value instanceof Int32Array) {
    throw new M2SError('STRUCTURE_TAG_INVALID', 'block_palette must be a compound list');
  }
  const paletteEntries = blockPalette.value.map(parsePermutation);
  if (paletteEntries.length > LIMITS.maxPaletteSize) {
    throw new M2SError('LIMIT_PALETTE_SIZE', 'Block palette exceeds the configured permutation limit');
  }
  const blockPositionData = asCompound(required(defaultPalette, 'block_position_data'), 'block_position_data');
  const data: StructureData = {
    formatVersion: STRUCTURE_FORMAT_VERSION,
    size,
    primary,
    secondary,
    palette: paletteEntries,
    entities,
    blockPositionData,
    worldOrigin,
  };
  validateStructure(data);
  return data;
}

export function decodeStructure(bytes: Uint8Array): StructureData {
  return structureFromRoot(decodeNbt(bytes, { typedIntLists: true }));
}
