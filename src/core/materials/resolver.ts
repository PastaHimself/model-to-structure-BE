import { M2SError, type DiagnosticContext } from '../diagnostics.js';
import type { NormalizedElement, NormalizedGroup, NormalizedModel, TextureReference } from '../model.js';
import type { VoxelMaterial } from '../voxelization/types.js';
import { compareStrings } from '../types.js';
import {
  compilePalette,
  resolvePaletteReference,
  type PaletteCompilation,
} from './palette.js';
import type { ConfiguredMaterialResolver, ResolvedPalette } from './types.js';
import { displayValue, isRecord, isUnknownArray, normalizeToken, type UnknownRecord } from './utils.js';

interface MappingMatch {
  readonly key: string;
  readonly value: unknown;
}

interface MappingTable {
  readonly values: ReadonlyMap<string, unknown>;
  readonly normalized: ReadonlyMap<string, readonly string[]>;
}

interface ResolvedReference {
  readonly permutation: VoxelMaterial['permutation'];
  readonly role: string;
}

function configError(message: string, jsonPath: string): M2SError {
  return new M2SError('PALETTE_INVALID', message, { jsonPath });
}

function unresolved(element: NormalizedElement, reference: unknown, reason: string): M2SError {
  const material = displayValue(reference);
  const group = element.groupPath.length === 0 ? '' : ` (group ${element.groupPath.join('/')})`;
  return new M2SError('MATERIAL_UNRESOLVED', `Unable to resolve material ${material} for element ${element.uuid}${group}: ${reason}`, {
    elementUuid: element.uuid,
    groupPath: element.groupPath,
    details: { material, reason },
  });
}

function mappingEntries(input: unknown, path: string): Array<readonly [string, unknown]> {
  if (isUnknownArray(input)) {
    return input.map((entry, index) => {
      const entryPath = `${path}[${index}]`;
      if (!isRecord(entry)) throw configError(`Mapping ${entryPath} must be an object`, entryPath);
      const key = entry.key ?? entry.group ?? entry.groupUuid ?? entry.texture ?? entry.textureUuid ?? entry.uuid ?? entry.name ?? entry.path;
      const value = hasMappingValue(entry);
      if (typeof key !== 'string' || key.trim().length === 0 || value === undefined) {
        throw configError(`Mapping ${entryPath} requires a key and material value`, entryPath);
      }
      return [key, value] as const;
    });
  }
  if (!isRecord(input)) throw configError(`Mapping ${path} must be an object or array`, path);
  if (Object.keys(input).length === 1 && (input.mappings !== undefined || input.map !== undefined)) {
    return mappingEntries(input.mappings ?? input.map, `${path}.mappings`);
  }
  return Object.entries(input).map(([key, value]) => {
    if (key.trim().length === 0 || value === undefined) throw configError(`Mapping ${path}.${key} is invalid`, `${path}.${key}`);
    return [key, value] as const;
  });
}

function hasMappingValue(entry: UnknownRecord): unknown {
  if (entry.material !== undefined) return entry.material;
  if (entry.value !== undefined) return entry.value;
  if (entry.block !== undefined) return entry;
  if (entry.permutation !== undefined) return entry.permutation;
  return undefined;
}

function makeMappingTable(inputs: readonly unknown[], path: string): MappingTable {
  const values = new Map<string, unknown>();
  inputs.forEach((input, index) => {
    if (input === undefined) return;
    for (const [key, value] of mappingEntries(input, `${path}[${index}]`)) {
      values.set(key.trim(), value);
    }
  });
  const normalized = new Map<string, string[]>();
  for (const key of [...values.keys()].sort(compareStrings)) {
    const token = normalizeToken(key);
    if (token.length === 0) throw configError(`Mapping key ${key} is empty after normalization`, path);
    const existing = normalized.get(token) ?? [];
    existing.push(key);
    normalized.set(token, existing);
  }
  return { values, normalized };
}

function lookupMapping(
  table: MappingTable,
  keys: readonly string[],
  context: DiagnosticContext,
): MappingMatch | undefined {
  for (const key of keys) {
    if (key.length === 0) continue;
    if (table.values.has(key)) return { key, value: table.values.get(key) };
  }
  for (const key of keys) {
    const token = normalizeToken(key);
    const matches = table.normalized.get(token);
    if (matches === undefined || matches.length === 0) continue;
    if (matches.length > 1) {
      const distinct = new Set(matches.map((match) => displayValue(table.values.get(match))));
      if (distinct.size > 1) {
        throw new M2SError('MATERIAL_AMBIGUOUS', `Multiple mappings match ${key}`, {
          ...context,
          details: { key, mappings: matches },
        });
      }
    }
    const matched = matches[0];
    if (matched !== undefined) return { key: matched, value: table.values.get(matched) };
  }
  return undefined;
}

function definedValue(record: UnknownRecord, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined) return record[key];
  }
  return undefined;
}

function normalizeConfigInput(config: unknown): unknown {
  if (typeof config !== 'string') return config;
  try {
    const parsed: unknown = JSON.parse(config);
    return parsed;
  } catch {
    // Preset names and invalid JSON are diagnosed by compilePalette.
    return config;
  }
}

function groupKeys(group: NormalizedGroup | undefined, uuid: string, element: NormalizedElement, index: number): string[] {
  const path = group?.groupPath ?? element.groupPath.slice(0, index + 1);
  return [
    uuid,
    path.join('/'),
    path.join('.'),
    path.join(' > '),
    group?.name ?? path[path.length - 1] ?? '',
  ];
}

function textureKeys(uuid: string, texture: TextureReference | undefined): string[] {
  return [
    uuid,
    texture?.name ?? '',
    texture?.path ?? '',
    texture?.relativePath ?? '',
    texture?.source ?? '',
  ];
}

function roleFor(reference: unknown, fallback: string): string {
  if (typeof reference === 'string' && reference.trim().length > 0) return reference.trim();
  if (isRecord(reference)) {
    for (const key of ['role', 'material', 'block', 'name'] as const) {
      const value = reference[key];
      if (typeof value === 'string' && value.trim().length > 0) return value.trim();
    }
    if (reference.permutation !== undefined) return roleFor(reference.permutation, fallback);
  }
  return fallback;
}

function resolveReference(
  compilation: PaletteCompilation,
  reference: unknown,
  roleFallback: string,
  element: NormalizedElement,
): ResolvedReference {
  const context: DiagnosticContext = { elementUuid: element.uuid, groupPath: element.groupPath };
  try {
    const permutation = resolvePaletteReference(compilation, reference, context);
    return { permutation, role: roleFor(reference, roleFallback) };
  } catch (error) {
    if (error instanceof M2SError && error.code === 'MATERIAL_UNRESOLVED') {
      throw new M2SError(error.code, error.message, {
        elementUuid: element.uuid,
        groupPath: element.groupPath,
        details: { ...error.context.details, elementUuid: element.uuid },
      }, { cause: error });
    }
    throw error;
  }
}

function groupReference(
  element: NormalizedElement,
  model: NormalizedModel,
  mappings: MappingTable,
): MappingMatch | undefined {
  const groups = new Map(model.groups.map((group) => [group.uuid, group] as const));
  for (let index = element.groupUuids.length - 1; index >= 0; index -= 1) {
    const uuid = element.groupUuids[index];
    if (uuid === undefined) continue;
    const group = groups.get(uuid);
    const configured = lookupMapping(mappings, groupKeys(group, uuid, element, index), {
      elementUuid: element.uuid,
      groupPath: element.groupPath,
    });
    if (configured !== undefined) return configured;
    if (group?.material !== undefined) return { key: group.uuid, value: group.material };
  }
  return undefined;
}

function textureReference(
  element: NormalizedElement,
  model: NormalizedModel,
  mappings: MappingTable,
): MappingMatch | undefined {
  const textures = new Map(model.textures.map((texture) => [texture.uuid, texture] as const));
  const uuids = [...new Set(element.textureUuids)].sort(compareStrings);
  for (const uuid of uuids) {
    const match = lookupMapping(mappings, textureKeys(uuid, textures.get(uuid)), {
      elementUuid: element.uuid,
      groupPath: element.groupPath,
    });
    if (match !== undefined) return match;
  }
  return undefined;
}

/**
 * Create a resolver compatible with voxelization's MaterialResolver type.
 *
 * Canonical config: { preset, palette, materials, groups, textures, fallback,
 * registry }. groupMaterials/groupMappings and textureMaterials/textureMappings
 * are accepted as explicit aliases for groups and textures.
 */
export function createMaterialResolver(config: unknown = {}): ConfiguredMaterialResolver {
  const normalizedConfig = normalizeConfigInput(config);
  const compilation = compilePalette(normalizedConfig);
  const record = isRecord(normalizedConfig) ? normalizedConfig : {};
  const groupMappings = makeMappingTable([
    record.groups,
    record.groupMaterials,
    record.groupMappings,
    record.groupMap,
  ], 'groups');
  const textureMappings = makeMappingTable([
    record.textures,
    record.textureMaterials,
    record.textureMappings,
    record.textureMap,
  ], 'textures');
  const fallback = definedValue(record, ['fallback', 'fallbackMaterial', 'defaultMaterial', 'default']);

  const resolver = (element: NormalizedElement, model: NormalizedModel): VoxelMaterial => {
    if (element.material !== undefined) {
      return resolveReference(compilation, element.material, element.material, element);
    }
    const group = groupReference(element, model, groupMappings);
    if (group !== undefined) return resolveReference(compilation, group.value, group.key, element);
    const texture = textureReference(element, model, textureMappings);
    if (texture !== undefined) return resolveReference(compilation, texture.value, texture.key, element);
    if (fallback !== undefined) return resolveReference(compilation, fallback, 'fallback', element);
    throw unresolved(element, element.material, 'no element, group, texture, or fallback mapping was provided');
  };
  Object.defineProperty(resolver, 'palette', {
    value: compilation.resolved,
    enumerable: true,
    configurable: false,
    writable: false,
  });
  return resolver as ConfiguredMaterialResolver;
}

/** Expose the compiled palette type for callers that want to inspect a factory. */
export type MaterialResolverPalette = ResolvedPalette;
