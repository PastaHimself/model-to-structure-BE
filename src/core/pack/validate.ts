import { M2SError } from '../diagnostics.js';
import { LIMITS } from '../limits.js';
import { decodeStructure } from '../structure/index.js';
import {
  FEATURE_RULES_FORMAT,
  PACK_MANIFEST_FORMAT,
  PACK_MIN_ENGINE_VERSION,
  STRUCTURE_FEATURE_FORMAT,
  type PackFile,
  type PackValidationReport,
} from './types.js';

type UnknownRecord = Record<string, unknown>;

interface PendingFeature {
  readonly id: string;
  readonly references: readonly string[];
  readonly structureReferences: readonly string[];
}

const decoder = new TextDecoder('utf-8', { fatal: true });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FULL_IDENTIFIER = /^[a-z0-9_.-]+:[a-z0-9_]+$/;

function fail(code: string, message: string, path?: string): never {
  throw new M2SError(code, path === undefined ? message : `${path}: ${message}`, path === undefined ? {} : { jsonPath: path });
}

function asRecord(value: unknown, path: string): UnknownRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail('PACK_JSON_INVALID', 'expected an object', path);
  return value as UnknownRecord;
}

function asString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) fail('PACK_JSON_INVALID', 'expected a non-empty string', path);
  return value;
}

function asInteger(value: unknown, path: string, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) {
    fail('PACK_JSON_INVALID', `expected an integer >= ${minimum}`, path);
  }
  return value;
}

function asIdentifier(value: unknown, path: string): string {
  const identifier = asString(value, path);
  if (!FULL_IDENTIFIER.test(identifier)) fail('PACK_IDENTIFIER_INVALID', 'expected namespace:name', path);
  return identifier;
}

function parseJson(data: Uint8Array, path: string): unknown {
  try {
    return JSON.parse(decoder.decode(data)) as unknown;
  } catch (error) {
    throw new M2SError('PACK_JSON_INVALID', `Invalid JSON: ${error instanceof Error ? error.message : String(error)}`, {
      jsonPath: path,
    }, { cause: error });
  }
}

function validatePath(path: string): void {
  if (path.length === 0 || path.startsWith('/') || path.includes('\\') || path.includes('\0')) {
    fail('PACK_PATH_INVALID', 'unsafe pack path', path);
  }
  if (path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
    fail('PACK_PATH_INVALID', 'unsafe pack path segment', path);
  }
  const allowed = path === 'manifest.json' ||
    (path.startsWith('structures/') && path.endsWith('.mcstructure')) ||
    (path.startsWith('features/') && path.endsWith('.json')) ||
    (path.startsWith('feature_rules/') && path.endsWith('.json'));
  if (!allowed) fail('PACK_UNEXPECTED_FILE', 'unexpected pack file', path);
}

function filenameIdentifier(path: string): string {
  const filename = path.slice(path.lastIndexOf('/') + 1);
  return filename.endsWith('.json') ? filename.slice(0, -5) : filename.replace(/\.mcstructure$/, '');
}

function validateVersion(value: unknown, path: string): void {
  if (!Array.isArray(value) || value.length !== 3) fail('PACK_JSON_INVALID', 'expected a three-part version', path);
  for (let index = 0; index < 3; index += 1) asInteger(value[index], `${path}[${index}]`);
}

function validateManifest(root: UnknownRecord): { headerUuid: string; moduleUuid: string } {
  if (root.format_version !== PACK_MANIFEST_FORMAT) fail('PACK_MANIFEST_INVALID', 'format_version must be 2', 'manifest.json');
  const header = asRecord(root.header, 'manifest.json.header');
  asString(header.name, 'manifest.json.header.name');
  asString(header.description, 'manifest.json.header.description');
  const headerUuid = asString(header.uuid, 'manifest.json.header.uuid');
  if (!UUID.test(headerUuid)) fail('PACK_MANIFEST_INVALID', 'invalid header UUID', 'manifest.json.header.uuid');
  validateVersion(header.version, 'manifest.json.header.version');
  const minimum = header.min_engine_version;
  if (!Array.isArray(minimum) || minimum.length !== PACK_MIN_ENGINE_VERSION.length ||
      minimum.some((value, index) => value !== PACK_MIN_ENGINE_VERSION[index])) {
    fail('PACK_MIN_ENGINE_INVALID', `min_engine_version must be [${PACK_MIN_ENGINE_VERSION.join(', ')}]`, 'manifest.json.header.min_engine_version');
  }
  if (!Array.isArray(root.modules) || root.modules.length !== 1) fail('PACK_MANIFEST_INVALID', 'expected one data module', 'manifest.json.modules');
  const module = asRecord(root.modules[0], 'manifest.json.modules[0]');
  if (module.type !== 'data') fail('PACK_MANIFEST_INVALID', 'module type must be data', 'manifest.json.modules[0].type');
  const moduleUuid = asString(module.uuid, 'manifest.json.modules[0].uuid');
  if (!UUID.test(moduleUuid)) fail('PACK_MANIFEST_INVALID', 'invalid module UUID', 'manifest.json.modules[0].uuid');
  if (moduleUuid === headerUuid) fail('PACK_MANIFEST_INVALID', 'header and module UUIDs must differ', 'manifest.json');
  validateVersion(module.version, 'manifest.json.modules[0].version');
  return { headerUuid, moduleUuid };
}

function description(body: UnknownRecord, path: string, filePath: string): { id: string; placesFeature?: string } {
  const value = asRecord(body.description, `${path}.description`);
  const id = asIdentifier(value.identifier, `${path}.description.identifier`);
  if (id.slice(id.indexOf(':') + 1) !== filenameIdentifier(filePath)) {
    fail('PACK_IDENTIFIER_INVALID', 'identifier name must match its filename', `${path}.description.identifier`);
  }
  const places = value.places_feature;
  return { id, ...(places === undefined ? {} : { placesFeature: asIdentifier(places, `${path}.description.places_feature`) }) };
}

function validateCoordinate(value: unknown, path: string): void {
  if (typeof value === 'number' && Number.isFinite(value)) return;
  const coordinate = asRecord(value, path);
  if (coordinate.distribution !== 'uniform') fail('PACK_FEATURE_INVALID', 'expected a uniform distribution', path);
  if (!Array.isArray(coordinate.extent) || coordinate.extent.length !== 2 ||
      coordinate.extent.some((entry) => typeof entry !== 'number' || !Number.isFinite(entry))) {
    fail('PACK_FEATURE_INVALID', 'expected two finite extent values', `${path}.extent`);
  }
}

function parseFeature(path: string, root: UnknownRecord): PendingFeature {
  if (root.format_version !== STRUCTURE_FEATURE_FORMAT) {
    fail('PACK_FEATURE_FORMAT_UNSUPPORTED', `expected format_version ${STRUCTURE_FEATURE_FORMAT}`, path);
  }
  const keys = Object.keys(root).filter((key) => key.startsWith('minecraft:'));
  if (keys.length !== 1) fail('PACK_FEATURE_INVALID', 'expected exactly one feature body', path);
  const key = keys[0];
  if (key === undefined) fail('PACK_FEATURE_INVALID', 'missing feature body', path);
  const body = asRecord(root[key], `${path}.${key}`);
  const desc = description(body, `${path}.${key}`, path);
  if (key === 'minecraft:structure_template_feature') {
    const structure = asIdentifier(body.structure_name, `${path}.structure_name`);
    const facing = asString(body.facing_direction, `${path}.facing_direction`);
    if (!['north', 'south', 'east', 'west', 'random'].includes(facing)) {
      fail('PACK_FEATURE_INVALID', 'invalid facing_direction', `${path}.facing_direction`);
    }
    asInteger(body.adjustment_radius, `${path}.adjustment_radius`);
    asInteger(body.ground_level, `${path}.ground_level`);
    if (body.constraints !== undefined) asRecord(body.constraints, `${path}.constraints`);
    return { id: desc.id, references: [], structureReferences: [structure] };
  }
  if (key === 'minecraft:weighted_random_feature') {
    if (!Array.isArray(body.features) || body.features.length === 0) fail('PACK_FEATURE_INVALID', 'expected weighted features', `${path}.features`);
    const references = body.features.map((entry, index) => {
      const entryPath = `${path}.features[${index}]`;
      if (!Array.isArray(entry) || entry.length !== 2) fail('PACK_FEATURE_INVALID', 'expected [feature, weight]', entryPath);
      const reference = asIdentifier(entry[0], `${entryPath}[0]`);
      const weight: unknown = entry[1];
      if (typeof weight !== 'number' || !Number.isSafeInteger(weight) || weight <= 0) {
        fail('PACK_FEATURE_INVALID', 'weight must be a positive integer', `${entryPath}[1]`);
      }
      return reference;
    });
    return { id: desc.id, references, structureReferences: [] };
  }
  if (key === 'minecraft:scatter_feature') {
    const reference = asIdentifier(body.places_feature, `${path}.places_feature`);
    asInteger(body.iterations, `${path}.iterations`, 1);
    const chance = body.scatter_chance;
    if (typeof chance !== 'number' || !Number.isFinite(chance) || chance < 0 || chance > 100) {
      fail('PACK_FEATURE_INVALID', 'scatter_chance must be from 0 to 100', `${path}.scatter_chance`);
    }
    validateCoordinate(body.x, `${path}.x`);
    validateCoordinate(body.y, `${path}.y`);
    validateCoordinate(body.z, `${path}.z`);
    return { id: desc.id, references: [reference], structureReferences: [] };
  }
  fail('PACK_FEATURE_UNSUPPORTED', `unsupported feature type ${key}`, path);
}

function parseFeatureRule(path: string, root: UnknownRecord): PendingFeature {
  if (root.format_version !== FEATURE_RULES_FORMAT) {
    fail('PACK_FEATURE_RULE_FORMAT_UNSUPPORTED', `expected format_version ${FEATURE_RULES_FORMAT}`, path);
  }
  const body = asRecord(root['minecraft:feature_rules'], `${path}.minecraft:feature_rules`);
  const desc = description(body, `${path}.minecraft:feature_rules`, path);
  if (desc.placesFeature === undefined) fail('PACK_FEATURE_RULE_INVALID', 'missing places_feature', path);
  const conditions = asRecord(body.conditions, `${path}.conditions`);
  asString(conditions.placement_pass, `${path}.conditions.placement_pass`);
  if (!Array.isArray(conditions['minecraft:biome_filter']) || conditions['minecraft:biome_filter'].length === 0) {
    fail('PACK_FEATURE_RULE_INVALID', 'expected a biome filter', `${path}.conditions.minecraft:biome_filter`);
  }
  const distribution = asRecord(body.distribution, `${path}.distribution`);
  asInteger(distribution.iterations, `${path}.distribution.iterations`, 1);
  validateCoordinate(distribution.x, path+'.distribution.x');
  validateCoordinate(distribution.z, path+'.distribution.z');
  if (distribution.coordinate_eval_order !== 'zxy' || typeof distribution.y !== 'string' ||
      !/^query\.heightmap\(variable\.worldx, variable\.worldz\)(?: [+-] \d+)?$/.test(distribution.y)) {
    fail('PACK_FEATURE_RULE_INVALID', 'Expected surface height after horizontal placement', path);
  }
  return { id: desc.id, references: [desc.placesFeature], structureReferences: [] };
}

/** Re-parses emitted pack files and validates all references and structure binaries. */
export function validateBehaviorPackFiles(files: readonly PackFile[]): PackValidationReport {
  const byPath = new Map<string, Uint8Array>();
  let totalBytes = 0;
  for (const file of files) {
    validatePath(file.path);
    if (byPath.has(file.path)) fail('PACK_OUTPUT_COLLISION', 'duplicate file path', file.path);
    if (!(file.data instanceof Uint8Array)) fail('PACK_BINARY_INVALID', 'file data must be Uint8Array', file.path);
    totalBytes += file.data.byteLength;
    if (totalBytes > LIMITS.maxPackOutputBytes) fail('LIMIT_PACK_OUTPUT', 'pack output is too large', file.path);
    byPath.set(file.path, file.data);
  }
  const manifestBytes = byPath.get('manifest.json');
  if (manifestBytes === undefined) fail('PACK_MANIFEST_MISSING', 'manifest.json is required');
  const uuids = validateManifest(asRecord(parseJson(manifestBytes, 'manifest.json'), 'manifest.json'));

  const structurePaths = new Set<string>();
  const features: PendingFeature[] = [];
  const rules: PendingFeature[] = [];
  for (const [path, data] of byPath) {
    if (path.startsWith('structures/')) {
      decodeStructure(data);
      structurePaths.add(path);
    } else if (path.startsWith('features/')) {
      features.push(parseFeature(path, asRecord(parseJson(data, path), path)));
    } else if (path.startsWith('feature_rules/')) {
      rules.push(parseFeatureRule(path, asRecord(parseJson(data, path), path)));
    }
  }
  if (structurePaths.size === 0) fail('PACK_STRUCTURE_MISSING', 'at least one structure is required');
  if (features.length === 0) fail('PACK_FEATURE_MISSING', 'at least one feature is required');
  if (rules.length === 0) fail('PACK_FEATURE_RULE_MISSING', 'at least one feature rule is required');

  const identifiers = new Set<string>();
  for (const feature of [...features, ...rules]) {
    if (identifiers.has(feature.id)) fail('PACK_DUPLICATE_IDENTIFIER', `duplicate identifier ${feature.id}`);
    identifiers.add(feature.id);
  }
  const featureIds = new Set(features.map((feature) => feature.id));
  const referencedStructures = new Set<string>();
  for (const feature of [...features, ...rules]) {
    for (const reference of feature.references) {
      if (!featureIds.has(reference)) fail('PACK_REFERENCE_INVALID', `${feature.id} references missing feature ${reference}`);
    }
    for (const reference of feature.structureReferences) {
      const path = `structures/${reference.replace(':', '/')}.mcstructure`;
      if (!structurePaths.has(path)) fail('PACK_REFERENCE_INVALID', `${feature.id} references missing structure ${reference}`);
      referencedStructures.add(path);
    }
  }
  for (const path of structurePaths) {
    if (!referencedStructures.has(path)) fail('PACK_UNREFERENCED_STRUCTURE', 'structure is not referenced by a feature', path);
  }
  return {
    valid: true,
    files: byPath.size,
    bytes: totalBytes,
    structures: structurePaths.size,
    features: features.length,
    featureRules: rules.length,
    headerUuid: uuids.headerUuid,
    moduleUuid: uuids.moduleUuid,
  };
}
