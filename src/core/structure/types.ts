import type { NbtCompound } from '../nbt/index.js';
import type { Vec3 } from '../types.js';

export const BLOCK_PERMUTATION_VERSION = 18_168_865;
export const STRUCTURE_FORMAT_VERSION = 1 as const;

export type BlockStateValue = boolean | number | string;

export interface BlockPermutation {
  readonly name: string;
  readonly states: Readonly<Record<string, BlockStateValue>>;
  readonly version: number;
}

export interface StructureData {
  formatVersion: number;
  size: Vec3;
  primary: Int32Array;
  secondary: Int32Array;
  palette: readonly BlockPermutation[];
  entities: readonly NbtCompound[];
  blockPositionData: NbtCompound;
  worldOrigin: Vec3;
}
