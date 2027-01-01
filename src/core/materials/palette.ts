import { M2SError, type DiagnosticContext } from '../diagnostics.js';
import {
  normalizePalette,
  permutationKey,
  validatePermutation,
  type BlockPermutation,
  type BlockStateValue,
} from '../structure/index.js';
import { compareStrings } from '../types.js';
import {
  isBlockStateValue,
  normalizeRegistry,
  registeredBlockName,
  validateRuleValue,
  type NormalizedRegistry,
} from './registry.js';
import { normalizePresetName, presetDefinition } from './presets.js';
import { BUILTIN_PRESET_NAMES } from './types.js';
import type {
  ResolvedPalette,
  ResolvedPaletteEntry,
} from './types.js';
import {
  displayValue,
  hasOwn,
  isRecord,
  isUnknownArray,
  normalizeToken,
  type UnknownRecord,
} from './utils.js';

interface PaletteSpec {
  readonly definitions: Map<string, unknown>;
  readonly preset?: string;
  readonly registry?: unknown;
}

export interface PaletteCompilation {
  readonly resolved: ResolvedPalette;
  readonly registry: NormalizedRegistry;
}

interface CompileContext {
  readonly registry: NormalizedRegistry;
  readonly definitions: ReadonlyMap<string, unknown>;
  readonly cache: Map<string, BlockPermutation>;
}

const CONFIG_KEYS: ReadonlySet<string> = new Set([
  'preset',
  'palette',
  'materials',
  'registry',
  'groups',
  'groupMaterials',
  'groupMappings',
  'groupMap',
  'textures',
  'textureMaterials',
  'textureMappings',
  'textureMap',
  'fallback',
  'fallbackMaterial',
  'defaultMaterial',
  'default',
]);

function paletteError(message: string, jsonPath = 'palette', cause?: unknown): M2SError {
  return new M2SError('PALETTE_INVALID', message, { jsonPath }, cause === undefined ? undefined : { cause });
}

function unresolved(reference: unknown, context: DiagnosticContext, reason = 'unknown material'): M2SError {
  const material = displayValue(reference);
  const element = context.elementUuid === undefined ? '' : ` for element ${context.elementUuid}`;
  const group = context.groupPath === undefined || context.groupPath.length === 0
    ? ''
    : ` (group ${context.groupPath.join('/')})`;
  return new M2SError('MATERIAL_UNRESOLVED', `Unable to resolve material ${material}${element}${group}: ${reason}`, {
    ...context,
    details: { ...context.details, material, reason },
  });
}

function invalidState(block: string, key: string, message: string, context: DiagnosticContext): M2SError {
  return new M2SError('BLOCK_STATE_INVALID', `Invalid state ${block} ${key}: ${message}`, {
    ...context,
    details: { ...context.details, block, state: key },
  });
}

function at(context: DiagnosticContext, jsonPath: string): DiagnosticContext {
  return { ...context, jsonPath };
}

function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch (error) {
    throw paletteError('Palette JSON is invalid', 'palette', error);
  }
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) <= 0x1f) return true;
  }
  return false;
}

function addDefinition(definitions: Map<string, unknown>, key: string, value: unknown, path: string): void {
  if (key.trim().length === 0 || key.length > 128 || hasControlCharacters(key)) {
    throw paletteError(`Invalid logical material key at ${path}`, path);
  }
  if (value === undefined) throw paletteError(`Material ${key} has no definition`, path);
  definitions.set(key, value);
}

function addCollection(definitions: Map<string, unknown>, value: unknown, path: string): void {
  if (isUnknownArray(value)) {
    value.forEach((entry, index) => {
      const entryPath = `${path}[${index}]`;
      if (!isRecord(entry)) throw paletteError(`Palette entry ${entryPath} must be an object`, entryPath);
      const key = entry.key ?? entry.role ?? entry.name ?? entry.block ?? entry.material;
      if (typeof key !== 'string' || key.length === 0) {
        throw paletteError(`Palette entry ${entryPath} requires key, role, name, block, or material`, entryPath);
      }
      const definition = { ...entry };
      delete definition.key;
      if (entry.key !== undefined || entry.role !== undefined) delete definition.role;
      addDefinition(definitions, key, definition, entryPath);
    });
    return;
  }
  if (!isRecord(value)) throw paletteError(`Palette ${path} must be an object or array`, path);
  for (const key of Object.keys(value).sort(compareStrings)) {
    addDefinition(definitions, key, value[key], `${path}.${key}`);
  }
}

function mergeSpec(target: Map<string, unknown>, source: PaletteSpec): void {
  for (const [key, value] of source.definitions) target.set(key, value);
}

function specFromValue(value: unknown, path = 'palette', collection = false): PaletteSpec {
  if (typeof value === 'string') {
    const preset = normalizePresetName(value);
    if (preset !== undefined) {
      const definition = presetDefinition(preset);
      if (definition === undefined) throw paletteError(`Unknown built-in preset ${value}`, path);
      const definitions = new Map<string, unknown>();
      addCollection(definitions, definition, `preset.${preset}`);
      return { definitions, preset };
    }
    return specFromValue(parseJson(value), path, collection);
  }
  if (isUnknownArray(value)) {
    const definitions = new Map<string, unknown>();
    addCollection(definitions, value, path);
    return { definitions };
  }
  if (!isRecord(value)) throw paletteError(`Palette ${path} must be an object, array, preset name, or JSON text`, path);
  if (collection) {
    const definitions = new Map<string, unknown>();
    addCollection(definitions, value, path);
    return { definitions };
  }

  const definitions = new Map<string, unknown>();
  let preset: string | undefined;
  let registry: unknown = value.registry;
  const mergeNested = (nested: PaletteSpec): void => {
    mergeSpec(definitions, nested);
    if (nested.preset !== undefined) preset = nested.preset;
    if (registry === undefined && nested.registry !== undefined) registry = nested.registry;
  };

  if (value.preset !== undefined) {
    const nested = specFromValue(value.preset, `${path}.preset`);
    if (nested.preset === undefined) throw paletteError(`Unknown built-in preset ${displayValue(value.preset)}`, `${path}.preset`);
    mergeNested(nested);
  }
  if (value.palette !== undefined) mergeNested(specFromValue(value.palette, `${path}.palette`));
  if (value.materials !== undefined) {
    const nested = specFromValue(value.materials, `${path}.materials`, true);
    mergeNested(nested);
  }

  const hasConfig = Object.keys(value).some((key) => CONFIG_KEYS.has(key));
  if (!hasConfig) {
    addCollection(definitions, value, path);
  } else if (value.preset === undefined && value.palette === undefined && value.materials === undefined) {
    const direct = Object.fromEntries(Object.entries(value).filter(([key]) => !CONFIG_KEYS.has(key)));
    if (Object.keys(direct).length > 0) addCollection(definitions, direct, path);
  }

  // A single permutation is also a useful small custom palette.
  if (definitions.size === 0 && typeof value.name === 'string' && (hasOwn(value, 'states') || hasOwn(value, 'version'))) {
    addDefinition(definitions, value.name, value, path);
  }
  return { definitions, ...(preset === undefined ? {} : { preset }), ...(registry === undefined ? {} : { registry }) };
}

function findLogicalKey(
  reference: string,
  definitions: ReadonlyMap<string, unknown>,
  context: DiagnosticContext = {},
): string | undefined {
  if (definitions.has(reference)) return reference;
  const normalized = normalizeToken(reference);
  if (normalized.length === 0) return undefined;
  const matches = [...definitions.keys()].filter((key) => normalizeToken(key) === normalized).sort(compareStrings);
  if (matches.length > 1) {
    throw unresolved(reference, context, `ambiguous logical material aliases: ${matches.join(', ')}`);
  }
  return matches[0];
}

function defaultsFor(block: string, registry: NormalizedRegistry): Record<string, unknown> {
  const values = Object.create(null) as Record<string, unknown>;
  const definition = registry.blocks.get(block);
  if (definition === undefined) return values;
  for (const [key, rule] of definition.states) {
    if (hasOwn(rule, 'default')) values[key] = rule.default;
  }
  return values;
}

function canonicalPermutation(
  name: string,
  inputStates: Readonly<Record<string, unknown>>,
  version: unknown,
  registry: NormalizedRegistry,
  context: DiagnosticContext,
): BlockPermutation {
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version > 2_147_483_647) {
    throw new M2SError('BLOCK_VERSION_INVALID', `Invalid block permutation version for ${name}`, context);
  }
  const known = registry.blocks.get(name);
  const merged: Record<string, unknown> = defaultsFor(name, registry);
  for (const key of Object.keys(inputStates).sort(compareStrings)) merged[key] = inputStates[key];

  if (known !== undefined) {
    for (const [key, rule] of known.states) {
      if (rule.required === true && !hasOwn(merged, key)) {
        throw invalidState(name, key, 'is required', context);
      }
    }
  }

  const states = Object.create(null) as Record<string, BlockStateValue>;
  for (const key of Object.keys(merged).sort(compareStrings)) {
    const value = merged[key];
    if (key.length === 0) throw invalidState(name, key, 'state name must not be empty', context);
    const rule = known?.states.get(key);
    if (known !== undefined && rule === undefined) {
      throw invalidState(name, key, 'is not supported by the block registry', context);
    }
    if (rule !== undefined) {
      validateRuleValue(name, key, value, rule, at(context, `${context.jsonPath ?? 'material'}.states.${key}`));
      if (!isBlockStateValue(value)) throw invalidState(name, key, 'has an unsupported value', context);
      states[key] = value;
    } else {
      if (!isBlockStateValue(value)) {
        throw invalidState(name, key, 'must be a Boolean, integer, or string', at(context, `${context.jsonPath ?? 'material'}.states.${key}`));
      }
      states[key] = value;
    }
  }
  const frozenStates = Object.freeze(Object.fromEntries(Object.entries(states).sort(([left], [right]) => compareStrings(left, right))));
  const permutation: BlockPermutation = Object.freeze({ name, states: frozenStates, version });
  try {
    validatePermutation(permutation);
  } catch (error) {
    if (error instanceof M2SError) {
      throw new M2SError(error.code, error.message, { ...context, details: { ...context.details, block: name } }, { cause: error });
    }
    throw error;
  }
  return permutation;
}

function resolveBlockString(
  value: unknown,
  context: CompileContext,
  allowCustom: boolean,
  diagnosticContext: DiagnosticContext,
): BlockPermutation {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw unresolved(value, diagnosticContext, 'material name must be a non-empty string');
  }
  const name = value.trim();
  const registered = registeredBlockName(context.registry, name);
  const blockName = registered ?? (allowCustom && name.includes(':') ? name : undefined);
  if (blockName === undefined) throw unresolved(value, diagnosticContext);
  return canonicalPermutation(blockName, {}, context.registry.version, context.registry, diagnosticContext);
}

function applyOverrides(
  base: BlockPermutation,
  raw: UnknownRecord,
  context: CompileContext,
  diagnosticContext: DiagnosticContext,
): BlockPermutation {
  const hasStates = hasOwn(raw, 'states');
  const hasVersion = hasOwn(raw, 'version');
  if (!hasStates && !hasVersion) return base;
  let states: Readonly<Record<string, unknown>> = base.states;
  if (hasStates) {
    if (!isRecord(raw.states)) throw invalidState(base.name, 'states', 'must be an object', diagnosticContext);
    states = { ...base.states, ...raw.states };
  }
  return canonicalPermutation(
    base.name,
    states,
    hasVersion ? raw.version : base.version,
    context.registry,
    diagnosticContext,
  );
}

function resolveLogical(
  key: string,
  context: CompileContext,
  stack: readonly string[],
  diagnosticContext: DiagnosticContext,
): BlockPermutation {
  const cached = context.cache.get(key);
  if (cached !== undefined) return cached;
  if (stack.includes(key)) {
    throw paletteError(`Circular material alias: ${[...stack, key].join(' -> ')}`, diagnosticContext.jsonPath ?? 'palette');
  }
  const raw = context.definitions.get(key);
  if (raw === undefined) throw unresolved(key, diagnosticContext);
  const nextContext = at(diagnosticContext, `${diagnosticContext.jsonPath ?? 'palette'}.${key}`);
  const resolved = resolveRaw(raw, context, [...stack, key], nextContext, true);
  context.cache.set(key, resolved);
  return resolved;
}

function resolveRaw(
  raw: unknown,
  context: CompileContext,
  stack: readonly string[],
  diagnosticContext: DiagnosticContext,
  allowCustomBlock: boolean,
): BlockPermutation {
  if (typeof raw === 'string') {
    const logical = findLogicalKey(raw, context.definitions, diagnosticContext);
    if (logical !== undefined) return resolveLogical(logical, context, stack, diagnosticContext);
    return resolveBlockString(raw, context, allowCustomBlock, diagnosticContext);
  }
  if (!isRecord(raw)) throw unresolved(raw, diagnosticContext, 'definition must be a string or object');

  if (raw.permutation !== undefined) {
    const base = resolveRaw(raw.permutation, context, stack, diagnosticContext, allowCustomBlock);
    return applyOverrides(base, raw, context, diagnosticContext);
  }

  const hasMaterial = hasOwn(raw, 'material') && raw.material !== undefined;
  const hasBlock = hasOwn(raw, 'block') && raw.block !== undefined;
  const hasName = hasOwn(raw, 'name') && raw.name !== undefined;
  if (hasMaterial && (hasBlock || hasName)) {
    throw paletteError(`Material ${displayValue(raw)} cannot combine material with block or name`, diagnosticContext.jsonPath);
  }
  let base: BlockPermutation;
  if (hasMaterial) {
    if (typeof raw.material !== 'string') throw unresolved(raw.material, diagnosticContext, 'material alias must be a string');
    const logical = findLogicalKey(raw.material, context.definitions, diagnosticContext);
    base = logical === undefined
      ? resolveBlockString(raw.material, context, false, diagnosticContext)
      : resolveLogical(logical, context, stack, diagnosticContext);
  } else if (hasBlock || hasName) {
    const name = hasBlock ? raw.block : raw.name;
    if (hasBlock && hasName && raw.block !== raw.name) {
      throw paletteError(`Material ${displayValue(raw)} has conflicting block and name`, diagnosticContext.jsonPath);
    }
    base = resolveBlockString(name, context, true, diagnosticContext);
  } else {
    throw paletteError(`Material definition ${displayValue(raw)} requires material, block, name, or permutation`, diagnosticContext.jsonPath);
  }
  return applyOverrides(base, raw, context, diagnosticContext);
}

function compileDefinitions(spec: PaletteSpec): PaletteCompilation {
  const registry = normalizeRegistry(spec.registry);
  const context: CompileContext = { registry, definitions: spec.definitions, cache: new Map() };
  const entries: ResolvedPaletteEntry[] = [];
  for (const key of [...spec.definitions.keys()].sort(compareStrings)) {
    const permutation = resolveLogical(key, context, [], { jsonPath: 'palette' });
    entries.push(Object.freeze({ material: key, role: key, permutation }));
  }
  const materials = Object.freeze(Object.fromEntries(entries.map((entry) => [entry.material, entry.permutation])));
  const normalized = normalizePalette(entries.map((entry) => entry.permutation));
  const palette = Object.freeze([...normalized.palette]);
  const resolved: ResolvedPalette = Object.freeze({
    materials,
    entries: Object.freeze(entries),
    palette,
    permutations: palette,
    ...(spec.preset === undefined ? {} : { preset: spec.preset }),
  });
  return { resolved, registry };
}

/** Load, validate, and deterministically normalize a palette configuration. */
export function compilePalette(config: unknown = {}): PaletteCompilation {
  return compileDefinitions(specFromValue(config));
}

export function resolvePalette(config: unknown = {}): ResolvedPalette {
  return compilePalette(config).resolved;
}

export const loadPalette = resolvePalette;
export const validatePalette = resolvePalette;

/** Resolve one explicit definition without requiring a logical palette entry. */
export function resolveBlockPermutation(definition: unknown, registry?: unknown): BlockPermutation {
  const compilation = compileDefinitions({ definitions: new Map(), ...(registry === undefined ? {} : { registry }) });
  const context: CompileContext = {
    registry: compilation.registry,
    definitions: new Map(),
    cache: new Map(),
  };
  return resolveRaw(definition, context, [], { jsonPath: 'material' }, true);
}

export const resolvePermutation = resolveBlockPermutation;

/** Resolve a reference against an already compiled palette. */
export function resolvePaletteReference(
  compilation: PaletteCompilation,
  reference: unknown,
  context: DiagnosticContext = {},
): BlockPermutation {
  const definitions = new Map<string, unknown>(Object.entries(compilation.resolved.materials));
  const compileContext: CompileContext = {
    registry: compilation.registry,
    definitions,
    cache: new Map(),
  };
  if (typeof reference === 'string') {
    const logical = findLogicalKey(reference, definitions, context);
    if (logical !== undefined) return resolveLogical(logical, compileContext, [], context);
    const registered = registeredBlockName(compilation.registry, reference.trim());
    if (registered !== undefined) return resolveBlockString(registered, compileContext, false, context);
    const matches = [...definitions.entries()]
      .filter(([, permutation]) => isRecord(permutation) && permutation.name === reference.trim())
      .sort(([left], [right]) => compareStrings(left, right));
    const unique = new Map<string, BlockPermutation>();
    for (const [, raw] of matches) {
      const permutation = resolveRaw(raw, compileContext, [], context, false);
      unique.set(permutationKey(permutation), permutation);
    }
    if (unique.size === 1) {
      const permutation = unique.values().next().value;
      if (permutation !== undefined) return permutation;
    }
    if (unique.size > 1) throw unresolved(reference, context, 'multiple palette permutations use this block name');
  }
  return resolveRaw(reference, compileContext, [], context, typeof reference !== 'string');
}

export function getBuiltinPreset(name: string): ResolvedPalette {
  const normalized = normalizePresetName(name);
  if (normalized === undefined) throw paletteError(`Unknown built-in preset ${name}`, 'preset');
  return resolvePalette({ preset: normalized });
}

export function listBuiltinPresets(): readonly string[] {
  return Object.freeze([...BUILTIN_PRESET_NAMES]);
}
