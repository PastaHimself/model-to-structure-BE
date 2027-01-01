import { M2SError, type DiagnosticContext } from '../diagnostics.js';
import type { Vec3 } from '../types.js';

export type UnknownRecord = Record<string, unknown>;

export function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !isUnknownArray(value);
}

export function asRecord(value: unknown, code: string, message: string, context: DiagnosticContext = {}): UnknownRecord {
  if (!isRecord(value)) throw new M2SError(code, message, context);
  return value;
}

export function asArray(value: unknown, code: string, message: string, context: DiagnosticContext = {}): unknown[] {
  if (!isUnknownArray(value)) throw new M2SError(code, message, context);
  return value;
}

export function requiredUuid(record: UnknownRecord, context: DiagnosticContext): string {
  const uuid = record.uuid;
  if (typeof uuid !== 'string' || uuid.trim().length === 0) {
    throw new M2SError('UUID_MISSING', 'A non-empty UUID is required', { ...context, jsonPath: `${context.jsonPath ?? ''}.uuid` });
  }
  return uuid;
}

export function nodeName(record: UnknownRecord, fallback: string, context: DiagnosticContext): string {
  const value = record.name;
  if (value === undefined) return fallback;
  if (typeof value !== 'string') throw new M2SError('NAME_INVALID', 'Node name must be a string', context);
  return value.trim().length > 0 ? value : fallback;
}

export function optionalBoolean(
  record: UnknownRecord,
  key: string,
  fallback: boolean,
  code: string,
  context: DiagnosticContext,
): boolean {
  const value = record[key];
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new M2SError(code, `${key} must be a Boolean`, context);
  return value;
}

export function optionalString(
  record: UnknownRecord,
  key: string,
  code: string,
  context: DiagnosticContext,
): string | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new M2SError(code, `${key} must be a string`, context);
  return value;
}

export function vector(
  value: unknown,
  fallback: Vec3,
  code: string,
  context: DiagnosticContext,
): Vec3 {
  if (value === undefined) return fallback;
  if (!isUnknownArray(value) || value.length !== 3) {
    throw new M2SError(code, 'Expected an array of three finite numbers', context);
  }
  const x = value[0];
  const y = value[1];
  const z = value[2];
  if (
    typeof x !== 'number' || !Number.isFinite(x)
    || typeof y !== 'number' || !Number.isFinite(y)
    || typeof z !== 'number' || !Number.isFinite(z)
  ) {
    throw new M2SError(code, 'Expected an array of three finite numbers', context);
  }
  return [x, y, z];
}

export function optionalFiniteNumber(
  record: UnknownRecord,
  key: string,
  fallback: number,
  code: string,
  context: DiagnosticContext,
): number {
  const value = record[key];
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new M2SError(code, `${key} must be a finite number`, context);
  }
  return value;
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) <= 0x1f) return true;
  }
  return false;
}

export function materialName(value: unknown, context: DiagnosticContext): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 128 || hasControlCharacters(value)) {
    throw new M2SError('MATERIAL_INVALID', 'Material names must be non-empty, at most 128 characters, and contain no control characters', context);
  }
  return value.trim();
}

export interface M2SMetadata {
  readonly material?: string;
  readonly priority?: number;
  readonly carve: boolean;
}

export function parseM2S(record: UnknownRecord, context: DiagnosticContext): M2SMetadata {
  const value = record.m2s;
  if (value === undefined) return { carve: false };
  const metadata = asRecord(value, 'M2S_METADATA_INVALID', 'm2s metadata must be an object', context);
  const material = metadata.material === undefined ? undefined : materialName(metadata.material, context);
  const priorityValue = metadata.priority;
  let priority: number | undefined;
  if (priorityValue !== undefined) {
    if (typeof priorityValue !== 'number' || !Number.isInteger(priorityValue) || Math.abs(priorityValue) > 1_000_000) {
      throw new M2SError('PRIORITY_INVALID', 'm2s.priority must be an integer between -1,000,000 and 1,000,000', context);
    }
    priority = priorityValue;
  }
  const carve = optionalBoolean(metadata, 'carve', false, 'CARVE_FLAG_INVALID', context);
  return {
    ...(material === undefined ? {} : { material }),
    ...(priority === undefined ? {} : { priority }),
    carve,
  };
}
