import { M2SError } from '../diagnostics.js';
import { LIMITS } from '../limits.js';
import type { Vec3 } from '../types.js';
import {
  type BehaviorPackConfig,
  type PackAssetConfig,
  type PackConstraints,
  type PackRotation,
  type PackVersion,
} from './types.js';

type UnknownRecord = Record<string, unknown>;

const IDENTIFIER_NAME = /^[a-z0-9_]+$/;
const NAMESPACE = /^[a-z0-9_.-]+$/;
const FULL_IDENTIFIER = /^([a-z0-9_.-]+):([a-z0-9_]+)$/;
const BLOCK_IDENTIFIER = /^[a-z0-9_.-]+:[a-z0-9_]+$/;
const MAX_OFFSET = 1_000_000;

function invalid(message: string, jsonPath: string): never {
  throw new M2SError('PACK_CONFIG_INVALID', `${jsonPath}: ${message}`, { jsonPath });
}

function asRecord(value: unknown, jsonPath: string): UnknownRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    invalid('expected an object', jsonPath);
  }
  return value as UnknownRecord;
}

function asString(value: unknown, jsonPath: string, maxLength = 256): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    invalid(`expected a non-empty string of at most ${maxLength} characters`, jsonPath);
  }
  return value;
}

function asBoolean(value: unknown, jsonPath: string): boolean {
  if (typeof value !== 'boolean') invalid('expected a Boolean', jsonPath);
  return value;
}

function asInteger(value: unknown, jsonPath: string, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    invalid(`expected an integer from ${minimum} to ${maximum}`, jsonPath);
  }
  return value;
}

function asNumber(value: unknown, jsonPath: string, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    invalid(`expected a number from ${minimum} to ${maximum}`, jsonPath);
  }
  return value;
}

function parseName(value: unknown, jsonPath: string): string {
  const name = asString(value, jsonPath, 64);
  if (!IDENTIFIER_NAME.test(name)) invalid('expected lowercase letters, digits, and underscores', jsonPath);
  return name;
}

function parseNamespace(value: unknown, jsonPath: string): string {
  const namespace = asString(value, jsonPath, 64);
  if (!NAMESPACE.test(namespace) || namespace.endsWith('.')) invalid('invalid Minecraft namespace', jsonPath);
  return namespace;
}

function parseFullIdentifier(value: unknown, jsonPath: string): string {
  const identifier = asString(value, jsonPath, 160);
  if (!FULL_IDENTIFIER.test(identifier)) invalid('expected namespace:name', jsonPath);
  parseNamespace(identifier.split(':')[0], jsonPath);
  return identifier;
}

function parseVersion(value: unknown, jsonPath: string): PackVersion {
  if (!Array.isArray(value) || value.length !== 3) invalid('expected [major, minor, patch]', jsonPath);
  return Object.freeze([
    asInteger(value[0], `${jsonPath}[0]`, 0, 65_535),
    asInteger(value[1], `${jsonPath}[1]`, 0, 65_535),
    asInteger(value[2], `${jsonPath}[2]`, 0, 65_535),
  ] as const);
}

function parseOffset(value: unknown, jsonPath: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) invalid('expected three integers', jsonPath);
  return Object.freeze([
    asInteger(value[0], `${jsonPath}[0]`, -MAX_OFFSET, MAX_OFFSET),
    asInteger(value[1], `${jsonPath}[1]`, -MAX_OFFSET, MAX_OFFSET),
    asInteger(value[2], `${jsonPath}[2]`, -MAX_OFFSET, MAX_OFFSET),
  ] as const);
}

function parseRotation(value: unknown, jsonPath: string): PackRotation {
  if (value === 'random') return value;
  if (value === 0 || value === 90 || value === 180 || value === 270) return value;
  invalid('expected 0, 90, 180, 270, or "random"', jsonPath);
}

function parseStringList(value: unknown, jsonPath: string, pattern: RegExp, allowEmpty: boolean): readonly string[] {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    invalid(allowEmpty ? 'expected an array' : 'expected a non-empty array', jsonPath);
  }
  const values = value.map((entry, index) => {
    const item = asString(entry, `${jsonPath}[${index}]`, 128);
    if (!pattern.test(item)) invalid('invalid identifier', `${jsonPath}[${index}]`);
    return item;
  });
  return Object.freeze([...new Set(values)].sort());
}

function parseConstraints(value: unknown, jsonPath: string): PackConstraints {
  const raw = value === undefined ? {} : asRecord(value, jsonPath);
  const grounded = raw.grounded === undefined ? true : asBoolean(raw.grounded, `${jsonPath}.grounded`);
  const unburied = raw.unburied === undefined ? true : asBoolean(raw.unburied, `${jsonPath}.unburied`);
  const leveledMaxSteepness = raw.leveledMaxSteepness === undefined || raw.leveledMaxSteepness === null
    ? null
    : asInteger(raw.leveledMaxSteepness, `${jsonPath}.leveledMaxSteepness`, 0, LIMITS.maxStructureY);
  const blockIntersectionAllowlist = raw.blockIntersectionAllowlist === undefined
    ? Object.freeze(['minecraft:air'])
    : parseStringList(raw.blockIntersectionAllowlist, `${jsonPath}.blockIntersectionAllowlist`, BLOCK_IDENTIFIER, true);
  const onlyCheckMotionBlocking = raw.onlyCheckMotionBlocking === undefined
    ? false
    : asBoolean(raw.onlyCheckMotionBlocking, `${jsonPath}.onlyCheckMotionBlocking`);
  return Object.freeze({
    grounded,
    unburied,
    leveledMaxSteepness,
    blockIntersectionAllowlist,
    onlyCheckMotionBlocking,
  });
}

function parseAsset(value: unknown, index: number, namespace: string): PackAssetConfig {
  const jsonPath = `assets[${index}]`;
  const raw = asRecord(value, jsonPath);
  const id = parseName(raw.id, `${jsonPath}.id`);
  const structure = asString(raw.structure, `${jsonPath}.structure`, 260);
  if (structure.includes('\0') || structure.includes('\\') || structure.startsWith('/') || structure.split('/').includes('..')) {
    invalid('structure map keys must be safe relative paths', `${jsonPath}.structure`);
  }
  const structureId = raw.structureId === undefined
    ? `${namespace}:${id}`
    : parseFullIdentifier(raw.structureId, `${jsonPath}.structureId`);
  const rotation = raw.rotation === undefined ? 0 : parseRotation(raw.rotation, `${jsonPath}.rotation`);
  const weight = raw.weight === undefined ? 1 : asInteger(raw.weight, `${jsonPath}.weight`, 1, 1_000_000);
  const offset = raw.offset === undefined ? Object.freeze([0, 0, 0] as const) : parseOffset(raw.offset, `${jsonPath}.offset`);
  const groundLevel = raw.groundLevel === undefined
    ? 0
    : asInteger(raw.groundLevel, `${jsonPath}.groundLevel`, 0, LIMITS.maxStructureY - 1);
  const adjustmentRadius = raw.adjustmentRadius === undefined
    ? 0
    : asInteger(raw.adjustmentRadius, `${jsonPath}.adjustmentRadius`, 0, LIMITS.maxStructureX);
  const constraints = parseConstraints(raw.constraints, `${jsonPath}.constraints`);
  return Object.freeze({ id, structure, structureId, rotation, weight, offset, groundLevel, adjustmentRadius, constraints });
}

/** Validates an external JSON-shaped value and returns a fully defaulted immutable config. */
export function parseBehaviorPackConfig(input: unknown): BehaviorPackConfig {
  const raw = asRecord(input, 'pack');
  const namespace = parseNamespace(raw.namespace, 'pack.namespace');
  const id = parseName(raw.id, 'pack.id');
  const name = asString(raw.name, 'pack.name');
  const description = raw.description === undefined ? name : asString(raw.description, 'pack.description', 512);
  const version = raw.version === undefined ? Object.freeze([1, 0, 0] as const) : parseVersion(raw.version, 'pack.version');
  const biomeTags = raw.biomeTags === undefined
    ? Object.freeze(['overworld'])
    : parseStringList(raw.biomeTags, 'pack.biomeTags', NAMESPACE, false);
  const density = raw.density === undefined ? 1 : asInteger(raw.density, 'pack.density', 1, 1_024);
  const scatterChance = raw.scatterChance === undefined ? 100 : asNumber(raw.scatterChance, 'pack.scatterChance', 0, 100);
  const offset = raw.offset === undefined ? Object.freeze([0, 0, 0] as const) : parseOffset(raw.offset, 'pack.offset');
  if (!Array.isArray(raw.assets) || raw.assets.length === 0) invalid('expected a non-empty array', 'pack.assets');
  if (raw.assets.length > LIMITS.maxPackAssets) {
    throw new M2SError('LIMIT_PACK_ASSETS', `Pack has ${raw.assets.length} assets; maximum is ${LIMITS.maxPackAssets}`, {
      jsonPath: 'pack.assets',
      details: { maximum: LIMITS.maxPackAssets },
    });
  }
  const assets = raw.assets.map((asset, index) => parseAsset(asset, index, namespace));
  const ids = new Set<string>();
  for (const asset of assets) {
    if (ids.has(asset.id)) {
      throw new M2SError('PACK_DUPLICATE_IDENTIFIER', `Duplicate asset identifier: ${asset.id}`, {
        jsonPath: 'pack.assets',
        details: { identifier: asset.id },
      });
    }
    ids.add(asset.id);
  }
  assets.sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
  return Object.freeze({
    namespace,
    id,
    name,
    description,
    version,
    biomeTags,
    density,
    scatterChance,
    offset,
    assets: Object.freeze(assets),
  });
}
