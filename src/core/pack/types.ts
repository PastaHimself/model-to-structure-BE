import type { Vec3 } from '../types.js';

export const PACK_MANIFEST_FORMAT = 2 as const;
export const PACK_MIN_ENGINE_VERSION = Object.freeze([1, 26, 70] as const);
export const STRUCTURE_FEATURE_FORMAT = '1.20.30' as const;
export const FEATURE_RULES_FORMAT = '1.13.0' as const;

export type PackVersion = readonly [number, number, number];
export type PackRotation = 0 | 90 | 180 | 270 | 'random';

export interface PackConstraints {
  readonly grounded: boolean;
  readonly unburied: boolean;
  readonly leveledMaxSteepness: number | null;
  readonly blockIntersectionAllowlist: readonly string[];
  readonly onlyCheckMotionBlocking: boolean;
}

export interface PackAssetConfig {
  /** Feature identifier name and default structure identifier name. */
  readonly id: string;
  /** Key in the caller-provided binary structure map. */
  readonly structure: string;
  /** Fully qualified structure name, for example `m2s:pine_01`. */
  readonly structureId: string;
  readonly rotation: PackRotation;
  readonly weight: number;
  /** Relative placement offset, applied by a scatter wrapper when non-zero. */
  readonly offset: Vec3;
  /** Explicit Bedrock structure-feature ground level; independent of report anchors. */
  readonly groundLevel: number;
  readonly adjustmentRadius: number;
  readonly constraints: PackConstraints;
}

export interface BehaviorPackConfig {
  readonly namespace: string;
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly version: PackVersion;
  readonly biomeTags: readonly string[];
  readonly density: number;
  readonly scatterChance: number;
  /** Feature-rule offset from the surface heightmap. */
  readonly offset: Vec3;
  readonly assets: readonly PackAssetConfig[];
}

export interface PackFile {
  readonly path: string;
  readonly data: Uint8Array;
}

export interface PackStructureReport {
  readonly id: string;
  readonly path: string;
  readonly size: Vec3;
  readonly bytes: number;
}

export interface BehaviorPackResult {
  readonly config: BehaviorPackConfig;
  readonly files: readonly PackFile[];
  readonly headerUuid: string;
  readonly moduleUuid: string;
  readonly featureIds: readonly string[];
  readonly featureRuleId: string;
  readonly structures: readonly PackStructureReport[];
  readonly totalBytes: number;
}

export interface PackValidationReport {
  readonly valid: true;
  readonly files: number;
  readonly bytes: number;
  readonly structures: number;
  readonly features: number;
  readonly featureRules: number;
  readonly headerUuid: string;
  readonly moduleUuid: string;
}
