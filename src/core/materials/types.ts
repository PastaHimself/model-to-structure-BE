import type { BlockPermutation, BlockStateValue } from '../structure/index.js';
import type { MaterialResolver } from '../voxelization/types.js';

export type { BlockPermutation, BlockStateValue } from '../structure/index.js';

/** A logical material can be a block name, an alias, or a permutation definition. */
export type MaterialDefinition = string | BlockPermutation | MaterialDefinitionObject;

export interface MaterialDefinitionObject {
  readonly name?: string;
  readonly block?: string;
  readonly material?: string;
  readonly permutation?: unknown;
  readonly states?: Readonly<Record<string, unknown>>;
  readonly version?: number;
  readonly role?: string;
  readonly key?: string;
}

export type PaletteSource = string | readonly unknown[] | Readonly<Record<string, unknown>>;

/** Configuration accepted by resolvePalette and createMaterialResolver. */
export interface PaletteConfig {
  readonly preset?: string;
  readonly palette?: unknown;
  readonly materials?: unknown;
  readonly registry?: unknown;
  readonly [key: string]: unknown;
}

export interface MaterialResolverConfig extends PaletteConfig {
  readonly groups?: unknown;
  readonly groupMaterials?: unknown;
  readonly groupMappings?: unknown;
  readonly groupMap?: unknown;
  readonly textures?: unknown;
  readonly textureMaterials?: unknown;
  readonly textureMappings?: unknown;
  readonly textureMap?: unknown;
  readonly fallback?: unknown;
  readonly fallbackMaterial?: unknown;
  readonly defaultMaterial?: unknown;
  readonly default?: unknown;
}

export interface ResolvedPaletteEntry {
  readonly material: string;
  readonly role: string;
  readonly permutation: BlockPermutation;
}

export interface ResolvedPalette {
  /** Logical material key to its validated, immutable permutation. */
  readonly materials: Readonly<Record<string, BlockPermutation>>;
  /** Entries sorted by logical material key, independent of input order. */
  readonly entries: readonly ResolvedPaletteEntry[];
  /** Unique permutations sorted by the structure palette's deterministic key. */
  readonly palette: readonly BlockPermutation[];
  /** Alias for palette for callers that use permutation terminology. */
  readonly permutations: readonly BlockPermutation[];
  readonly preset?: string;
}

export type ConfiguredMaterialResolver = MaterialResolver & {
  readonly palette: ResolvedPalette;
};

export type BlockStateType = 'boolean' | 'integer' | 'string';

export interface BlockStateRule {
  readonly type: BlockStateType;
  readonly values?: readonly BlockStateValue[];
  readonly min?: number;
  readonly max?: number;
  readonly default?: BlockStateValue;
  readonly required?: boolean;
}

export interface BlockRegistryEntry {
  readonly states?: Readonly<Record<string, BlockStateRule>>;
  readonly defaults?: Readonly<Record<string, BlockStateValue>>;
}

/** The small, original registry format used by the built-in data and JSON fixtures. */
export interface BlockRegistry {
  readonly version?: number;
  readonly blocks: Readonly<Record<string, BlockRegistryEntry>>;
}

export const BUILTIN_PRESET_NAMES = [
  'oak',
  'spruce',
  'birch',
  'jungle',
  'dark_oak',
  'acacia',
  'mangrove',
  'stone',
  'mossy_stone',
  'snowy',
  'fantasy',
] as const;

export type BuiltinPresetName = (typeof BUILTIN_PRESET_NAMES)[number];
