import type { Diagnostic } from '../diagnostics.js';
import type { NormalizedElement, NormalizedModel } from '../model.js';
import type { BlockPermutation, StructureData } from '../structure/index.js';
import type { Vec3 } from '../types.js';

export interface VoxelMaterial {
  readonly permutation: BlockPermutation;
  readonly role: string;
}

export type MaterialResolver = (element: NormalizedElement, model: NormalizedModel) => VoxelMaterial;

export interface VoxelizationOptions {
  readonly unitsPerBlock?: number;
  readonly targetHeight?: number;
  readonly uniformScale?: number;
  readonly origin?: Vec3;
  readonly groundLevel?: number;
  readonly fractionalMode?: string;
  readonly terrainMode?: string;
  readonly tolerance?: number;
}

export interface TieConflict {
  readonly index: number;
  readonly position: Vec3;
  readonly priority: number;
  readonly elements: readonly [string, string];
  readonly chosen: string;
}

export interface ComponentReport {
  readonly id: number;
  readonly size: number;
  readonly min: Vec3;
  readonly max: Vec3;
  readonly touchesGround: boolean;
}

export interface ConversionReport {
  readonly sourceOrigin: Vec3;
  readonly sourceOffset: Vec3;
  readonly transformedAnchor: Vec3;
  readonly groundLevel: number;
  readonly dimensions: Vec3;
  readonly occupied: number;
  readonly empty: number;
  readonly explicitAir: number;
  readonly written: number;
  readonly overlaps: number;
  readonly lostClaims: number;
  readonly tiedConflictCount: number;
  readonly tiedConflicts: readonly TieConflict[];
  readonly coveredElements: readonly string[];
  readonly disappearingElements: readonly string[];
  readonly thinElements: readonly string[];
  readonly components: readonly ComponentReport[];
  readonly floatingComponents: number;
  readonly materialDistribution: Readonly<Record<string, number>>;
  readonly roleDistribution: Readonly<Record<string, number>>;
  readonly paletteComplexity: number;
  readonly voxelVisits: number;
}

export interface VoxelizationResult {
  readonly structure: StructureData;
  readonly report: ConversionReport;
  readonly diagnostics: readonly Diagnostic[];
}
