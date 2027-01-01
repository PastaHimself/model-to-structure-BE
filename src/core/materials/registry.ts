import { M2SError, type DiagnosticContext } from '../diagnostics.js';
import {
  BLOCK_PERMUTATION_VERSION,
  validatePermutation,
  type BlockStateValue,
} from '../structure/index.js';
import type {
  BlockRegistry,
  BlockRegistryEntry,
  BlockStateRule,
  BlockStateType,
} from './types.js';
import { hasOwn, isRecord, isUnknownArray, type UnknownRecord } from './utils.js';

export interface NormalizedBlock {
  readonly states: ReadonlyMap<string, BlockStateRule>;
}

export interface NormalizedRegistry {
  readonly version: number;
  readonly blocks: ReadonlyMap<string, NormalizedBlock>;
}

interface ParsedRegistry {
  readonly version?: number;
  readonly blocks: ReadonlyMap<string, NormalizedBlock>;
}

const STATE_TYPES: readonly BlockStateType[] = ['boolean', 'integer', 'string'];
const WOOD_TYPES = ['oak', 'spruce', 'birch', 'jungle', 'dark_oak', 'acacia', 'mangrove'] as const;

function stateRule(type: BlockStateType, defaultValue?: BlockStateValue, values?: readonly BlockStateValue[]): BlockStateRule {
  return Object.freeze({
    type,
    ...(defaultValue === undefined ? {} : { default: defaultValue }),
    ...(values === undefined ? {} : { values: Object.freeze([...values]) }),
  });
}

function integerRule(min: number, max: number, defaultValue: number): BlockStateRule {
  return Object.freeze({ type: 'integer', min, max, default: defaultValue });
}

function registryEntry(states: Readonly<Record<string, BlockStateRule>> = {}): BlockRegistryEntry {
  return Object.freeze({ states: Object.freeze({ ...states }) });
}

/**
 * Original minimal data for the documented compatibility subset. It deliberately
 * contains state rules, not Mojang's restricted vanilla metadata document.
 */
export const MINIMAL_BLOCK_REGISTRY: BlockRegistry = (() => {
  const blocks: Record<string, BlockRegistryEntry> = {
    'minecraft:air': registryEntry(),
    'minecraft:stone': registryEntry(),
    'minecraft:cobblestone': registryEntry(),
    'minecraft:mossy_cobblestone': registryEntry(),
    'minecraft:stone_bricks': registryEntry(),
    'minecraft:mossy_stone_bricks': registryEntry(),
    'minecraft:snow': registryEntry(),
    'minecraft:snow_layer': registryEntry({
      covered_bit: stateRule('boolean', false),
      height: integerRule(0, 7, 0),
    }),
    'minecraft:ice': registryEntry(),
    'minecraft:packed_ice': registryEntry(),
    'minecraft:purpur_block': registryEntry({
      pillar_axis: stateRule('string', 'y', ['x', 'y', 'z']),
    }),
    'minecraft:end_stone': registryEntry(),
    'minecraft:glowstone': registryEntry(),
    'minecraft:sea_lantern': registryEntry(),
    'minecraft:amethyst_block': registryEntry(),
    'minecraft:mangrove_roots': registryEntry(),
    'minecraft:muddy_mangrove_roots': registryEntry(),
    'minecraft:ladder': registryEntry({ facing_direction: integerRule(0, 5, 0) }),
    'minecraft:stone_button': registryEntry({ facing_direction: integerRule(0, 5, 0) }),
  };
  const axis = stateRule('string', 'y', ['x', 'y', 'z']);
  const persistent = stateRule('boolean', false);
  const update = stateRule('boolean', false);
  for (const wood of WOOD_TYPES) {
    blocks[`minecraft:${wood}_log`] = registryEntry({ pillar_axis: axis });
    blocks[`minecraft:${wood}_leaves`] = registryEntry({
      persistent_bit: persistent,
      update_bit: update,
    });
  }
  return Object.freeze({ version: BLOCK_PERMUTATION_VERSION, blocks: Object.freeze(blocks) });
})();

function registryError(message: string, jsonPath: string): M2SError {
  return new M2SError('REGISTRY_INVALID', message, { jsonPath });
}

function stateError(block: string, key: string, message: string, context: DiagnosticContext = {}): M2SError {
  return new M2SError('BLOCK_STATE_INVALID', `Invalid state ${block} ${key}: ${message}`, {
    ...context,
    details: { ...context.details, block, state: key },
  });
}

export function stateTypeOf(value: unknown): BlockStateType | undefined {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number' && Number.isInteger(value)) return 'integer';
  if (typeof value === 'string') return 'string';
  return undefined;
}

export function isBlockStateValue(value: unknown): value is BlockStateValue {
  return stateTypeOf(value) !== undefined;
}

export function validateRuleValue(
  block: string,
  key: string,
  value: unknown,
  rule: BlockStateRule,
  context: DiagnosticContext = {},
): asserts value is BlockStateValue {
  const actualType = stateTypeOf(value);
  if (actualType !== rule.type) {
    throw stateError(block, key, `expected ${rule.type}`, context);
  }
  if (rule.values !== undefined && !rule.values.some((candidate) => candidate === value)) {
    throw stateError(block, key, `expected one of ${rule.values.map(String).join(', ')}`, context);
  }
  if (typeof value === 'number') {
    if (rule.min !== undefined && value < rule.min) {
      throw stateError(block, key, `must be at least ${rule.min}`, context);
    }
    if (rule.max !== undefined && value > rule.max) {
      throw stateError(block, key, `must be at most ${rule.max}`, context);
    }
  }
}

function parseType(value: unknown, jsonPath: string): BlockStateType {
  const type = STATE_TYPES.find((candidate) => candidate === value);
  if (type === undefined) {
    throw registryError(`State rule ${jsonPath} must have type boolean, integer, or string`, jsonPath);
  }
  return type;
}

function parseRule(raw: unknown, jsonPath: string): BlockStateRule {
  if (typeof raw === 'string' && STATE_TYPES.some((type) => type === raw)) {
    return stateRule(parseType(raw, jsonPath));
  }
  const literalType = stateTypeOf(raw);
  if (literalType !== undefined && isBlockStateValue(raw)) return stateRule(literalType, raw);
  if (isUnknownArray(raw)) {
    const first = raw.find((value) => value !== undefined);
    const type = stateTypeOf(first);
    if (type === undefined) throw registryError(`State rule ${jsonPath} has no inferable type`, jsonPath);
    const values: BlockStateValue[] = [];
    for (const value of raw) {
      if (!isBlockStateValue(value) || stateTypeOf(value) !== type) {
        throw registryError(`State rule ${jsonPath} must contain only ${type} values`, jsonPath);
      }
      values.push(value);
    }
    return stateRule(type, undefined, values);
  }
  if (!isRecord(raw)) throw registryError(`State rule ${jsonPath} must be an object`, jsonPath);

  let type: BlockStateType;
  if (hasOwn(raw, 'type')) {
    type = parseType(raw.type, `${jsonPath}.type`);
  } else {
    const inferred = hasOwn(raw, 'default')
      ? stateTypeOf(raw.default)
      : isUnknownArray(raw.values)
        ? stateTypeOf(raw.values.find((value) => value !== undefined))
        : undefined;
    if (inferred === undefined) throw registryError(`State rule ${jsonPath} requires a type`, jsonPath);
    type = inferred;
  }

  let values: readonly BlockStateValue[] | undefined;
  if (raw.values !== undefined) {
    if (!isUnknownArray(raw.values)) {
      throw registryError(`State rule ${jsonPath}.values must be an array`, `${jsonPath}.values`);
    }
    const accepted: BlockStateValue[] = [];
    for (const value of raw.values) {
      if (!isBlockStateValue(value) || stateTypeOf(value) !== type) {
        throw registryError(`State rule ${jsonPath}.values must contain only ${type} values`, `${jsonPath}.values`);
      }
      accepted.push(value);
    }
    values = Object.freeze(accepted);
  }
  let minimum: number | undefined;
  let maximum: number | undefined;
  if (raw.min !== undefined) {
    if (typeof raw.min !== 'number' || !Number.isFinite(raw.min)) {
      throw registryError(`State rule ${jsonPath}.min must be finite`, `${jsonPath}.min`);
    }
    minimum = raw.min;
  }
  if (raw.max !== undefined) {
    if (typeof raw.max !== 'number' || !Number.isFinite(raw.max)) {
      throw registryError(`State rule ${jsonPath}.max must be finite`, `${jsonPath}.max`);
    }
    maximum = raw.max;
  }
  let required: boolean | undefined;
  if (raw.required !== undefined) {
    if (typeof raw.required !== 'boolean') {
      throw registryError(`State rule ${jsonPath}.required must be Boolean`, `${jsonPath}.required`);
    }
    required = raw.required;
  }
  let defaultValue: BlockStateValue | undefined;
  if (hasOwn(raw, 'default')) {
    if (!isBlockStateValue(raw.default)) {
      throw stateError('registry', jsonPath, 'default must be Boolean, integer, or string', { jsonPath });
    }
    defaultValue = raw.default;
  }
  const rule: BlockStateRule = Object.freeze({
    type,
    ...(values === undefined ? {} : { values }),
    ...(minimum === undefined ? {} : { min: minimum }),
    ...(maximum === undefined ? {} : { max: maximum }),
    ...(defaultValue === undefined ? {} : { default: defaultValue }),
    ...(required === undefined ? {} : { required }),
  });
  if (defaultValue !== undefined) validateRuleValue('registry', jsonPath, defaultValue, rule, { jsonPath });
  return rule;
}

function parseBlock(name: string, raw: unknown, jsonPath: string, version: number): NormalizedBlock {
  validatePermutation({ name, states: {}, version });
  if (!isRecord(raw)) throw registryError(`Registry block ${jsonPath} must be an object`, jsonPath);
  const statesValue = raw.states === undefined ? {} : raw.states;
  if (!isRecord(statesValue)) throw registryError(`Registry block ${jsonPath}.states must be an object`, `${jsonPath}.states`);
  const defaultsValue = raw.defaults === undefined ? raw.defaultStates : raw.defaults;
  if (defaultsValue !== undefined && !isRecord(defaultsValue)) {
    throw registryError(`Registry block ${jsonPath}.defaults must be an object`, `${jsonPath}.defaults`);
  }
  const states = new Map<string, BlockStateRule>();
  for (const key of Object.keys(statesValue).sort()) {
    states.set(key, parseRule(statesValue[key], `${jsonPath}.states.${key}`));
  }
  if (isRecord(defaultsValue)) {
    for (const key of Object.keys(defaultsValue).sort()) {
      const defaultValue = defaultsValue[key];
      const existing = states.get(key);
      if (existing === undefined) {
        const type = stateTypeOf(defaultValue);
        if (type === undefined || !isBlockStateValue(defaultValue)) {
          throw stateError(name, key, 'default must be Boolean, integer, or string', { jsonPath });
        }
        states.set(key, stateRule(type, defaultValue));
      } else if (!hasOwn(existing, 'default')) {
        validateRuleValue(name, key, defaultValue, existing, { jsonPath });
        states.set(key, Object.freeze({ ...existing, default: defaultValue }));
      }
    }
  }
  for (const [key, rule] of states) {
    if (hasOwn(rule, 'default')) validateRuleValue(name, key, rule.default, rule, { jsonPath });
  }
  return Object.freeze({ states });
}

function parseEntries(value: unknown, jsonPath: string): Array<readonly [string, unknown]> {
  if (isUnknownArray(value)) {
    return value.map((entry, index) => {
      const path = `${jsonPath}[${index}]`;
      if (!isRecord(entry)) throw registryError(`Registry entry ${path} must be an object`, path);
      const name = entry.name ?? entry.block;
      if (typeof name !== 'string' || name.length === 0) throw registryError(`Registry entry ${path} requires a name`, path);
      return [name, entry] as const;
    });
  }
  if (!isRecord(value)) throw registryError(`Registry blocks ${jsonPath} must be an object or array`, jsonPath);
  return Object.entries(value);
}

function parseRegistry(input: unknown): ParsedRegistry {
  if (!isRecord(input) && !isUnknownArray(input)) throw registryError('Registry must be an object or array', 'registry');
  const root: UnknownRecord = isRecord(input) ? input : { blocks: input };
  const versionValue = root.version;
  let version: number | undefined;
  if (versionValue !== undefined) {
    if (typeof versionValue !== 'number' || !Number.isInteger(versionValue) || versionValue < 0 || versionValue > 2_147_483_647) {
      throw new M2SError('BLOCK_VERSION_INVALID', 'Registry version must be a non-negative 32-bit integer', { jsonPath: 'registry.version' });
    }
    version = versionValue;
  }
  const entriesValue = hasOwn(root, 'blocks') ? root.blocks : root;
  const entries = parseEntries(entriesValue, hasOwn(root, 'blocks') ? 'registry.blocks' : 'registry');
  const blocks = new Map<string, NormalizedBlock>();
  for (const [name, raw] of entries) {
    if (name === 'version' && !hasOwn(root, 'blocks')) continue;
    const block = parseBlock(name, raw, `registry.blocks.${name}`, version ?? BLOCK_PERMUTATION_VERSION);
    blocks.set(name, block);
  }
  return { ...(version === undefined ? {} : { version }), blocks };
}

function mergeRegistries(base: NormalizedRegistry, overlay: ParsedRegistry): NormalizedRegistry {
  const blocks = new Map(base.blocks);
  for (const [name, block] of overlay.blocks) blocks.set(name, block);
  return Object.freeze({ version: overlay.version ?? base.version, blocks });
}

/** Parse a registry and overlay it on the verified built-in subset. */
export function normalizeRegistry(input?: unknown): NormalizedRegistry {
  const base = parseRegistry(MINIMAL_BLOCK_REGISTRY);
  const normalizedBase: NormalizedRegistry = {
    version: base.version ?? BLOCK_PERMUTATION_VERSION,
    blocks: base.blocks,
  };
  return input === undefined ? normalizedBase : mergeRegistries(normalizedBase, parseRegistry(input));
}

/** Return the registered spelling for a full or short vanilla block name. */
export function registeredBlockName(registry: NormalizedRegistry, name: string): string | undefined {
  const trimmed = name.trim();
  if (registry.blocks.has(trimmed)) return trimmed;
  if (!trimmed.includes(':')) {
    const vanilla = `minecraft:${trimmed}`;
    if (registry.blocks.has(vanilla)) return vanilla;
  }
  return undefined;
}
