import { M2SError } from '../diagnostics.js';
import { LIMITS } from '../limits.js';
import { compareStrings } from '../types.js';
import type { BlockPermutation, BlockStateValue } from './types.js';

const BLOCK_NAME = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;

export function permutationKey(permutation: BlockPermutation): string {
  const states = Object.entries(permutation.states)
    .sort(([left], [right]) => compareStrings(left, right))
    .map(([key, value]) => [key, typeof value, value] as const);
  return JSON.stringify([permutation.name, states, permutation.version]);
}

export function validatePermutation(permutation: BlockPermutation): void {
  if (!BLOCK_NAME.test(permutation.name)) {
    throw new M2SError('BLOCK_NAME_INVALID', `Invalid block identifier: ${permutation.name}`);
  }
  if (!Number.isInteger(permutation.version) || permutation.version < 0 || permutation.version > 2_147_483_647) {
    throw new M2SError('BLOCK_VERSION_INVALID', `Invalid block permutation version for ${permutation.name}`);
  }
  for (const [key, value] of Object.entries(permutation.states)) {
    if (key.length === 0) throw new M2SError('BLOCK_STATE_INVALID', `Empty state name on ${permutation.name}`);
    validateStateValue(permutation.name, key, value);
  }
}

function validateStateValue(block: string, key: string, value: BlockStateValue): void {
  if (typeof value === 'number' && !Number.isInteger(value)) {
    throw new M2SError('BLOCK_STATE_INVALID', `State ${block} ${key} must be an integer, Boolean, or string`);
  }
  if (typeof value !== 'boolean' && typeof value !== 'number' && typeof value !== 'string') {
    throw new M2SError('BLOCK_STATE_INVALID', `State ${block} ${key} has an unsupported type`);
  }
}

export interface NormalizedPalette {
  readonly palette: readonly BlockPermutation[];
  readonly remap: Int32Array;
  readonly identity: boolean;
}

export function normalizePalette(input: readonly BlockPermutation[]): NormalizedPalette {
  if (input.length > LIMITS.maxPaletteSize) {
    throw new M2SError('LIMIT_PALETTE_SIZE', 'Block palette exceeds the configured permutation limit');
  }
  const entries = input.map((permutation, index) => {
    validatePermutation(permutation);
    return { permutation, index, key: permutationKey(permutation) };
  });
  const unique = new Map<string, BlockPermutation>();
  for (const entry of entries) {
    if (!unique.has(entry.key)) unique.set(entry.key, entry.permutation);
  }
  const sorted = [...unique.entries()].sort(([left], [right]) => compareStrings(left, right));
  const indices = new Map<string, number>();
  sorted.forEach(([key], index) => indices.set(key, index));
  const remap = new Int32Array(entries.length);
  for (const entry of entries) {
    const mapped = indices.get(entry.key);
    if (mapped === undefined) throw new M2SError('INTERNAL_ERROR', 'Palette remap entry is missing');
    remap[entry.index] = mapped;
  }
  const identity = remap.length === sorted.length && [...remap].every((value, index) => value === index);
  return { palette: sorted.map(([, permutation]) => permutation), remap, identity };
}
