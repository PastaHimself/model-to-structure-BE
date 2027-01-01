import { M2SError, type DiagnosticContext } from '../diagnostics.js';
import type { NormalizedElement } from '../model.js';
import type { Vec3 } from '../types.js';
import type { VoxelizationOptions } from './types.js';

export const DEFAULT_UNITS_PER_BLOCK = 16;
export const DEFAULT_TOLERANCE = 1e-9;

export interface ScaleSettings {
  readonly scale: number;
  readonly origin: Vec3;
  readonly tolerance: number;
  readonly fractionalMode: 'center' | 'error';
  readonly terrainMode: 'preserve' | 'carve';
}

export interface AxisRange {
  start: number;
  end: number;
}

export function scaleSettings(elements: readonly NormalizedElement[], options: VoxelizationOptions): ScaleSettings {
  const defined = [options.unitsPerBlock, options.targetHeight, options.uniformScale].filter((value) => value !== undefined).length;
  if (defined > 1) throw new M2SError('SCALE_OPTIONS_EXCLUSIVE', 'unitsPerBlock, targetHeight, and uniformScale are mutually exclusive');
  const origin = options.origin ?? [0, 0, 0];
  if (!origin.every((value) => Number.isFinite(value))) throw new M2SError('ORIGIN_INVALID', 'origin must contain three finite numbers');
  const tolerance = options.tolerance ?? DEFAULT_TOLERANCE;
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance >= 0.5) {
    throw new M2SError('TOLERANCE_INVALID', 'tolerance must be finite and in the range [0, 0.5)');
  }
  const fractionalMode = options.fractionalMode ?? 'center';
  if (fractionalMode !== 'center' && fractionalMode !== 'error') {
    throw new M2SError('FRACTIONAL_MODE_INVALID', 'fractionalMode must be center or error');
  }
  const terrainMode = options.terrainMode ?? 'preserve';
  if (terrainMode !== 'preserve' && terrainMode !== 'carve') {
    throw new M2SError('TERRAIN_MODE_INVALID', 'terrainMode must be preserve or carve');
  }

  let scale: number;
  if (options.targetHeight !== undefined) {
    const minimumY = Math.min(...elements.map((element) => element.bounds.min[1]));
    const maximumY = Math.max(...elements.map((element) => element.bounds.max[1]));
    const height = maximumY - minimumY;
    if (!(height > 0) || !Number.isFinite(height)) throw new M2SError('SCALE_FACTOR_INVALID', 'targetHeight requires positive model height');
    scale = options.targetHeight / height;
  } else if (options.uniformScale !== undefined) {
    scale = options.uniformScale / DEFAULT_UNITS_PER_BLOCK;
  } else {
    scale = 1 / (options.unitsPerBlock ?? DEFAULT_UNITS_PER_BLOCK);
  }
  if (!Number.isFinite(scale) || scale <= 0) throw new M2SError('SCALE_FACTOR_INVALID', 'Scaling factors must be positive and finite');
  return { scale, origin, tolerance, fractionalMode, terrainMode };
}

export function snapNearInteger(value: number, tolerance: number): number {
  const rounded = Math.round(value);
  return Math.abs(value - rounded) <= tolerance ? rounded : value;
}

export function candidateRange(
  minimum: number,
  maximum: number,
  settings: ScaleSettings,
  context: DiagnosticContext,
): AxisRange {
  const min = snapNearInteger(minimum, settings.tolerance);
  const max = snapNearInteger(maximum, settings.tolerance);
  const minAligned = Math.abs(min - Math.round(min)) <= settings.tolerance;
  const maxAligned = Math.abs(max - Math.round(max)) <= settings.tolerance;
  if (minAligned && maxAligned) return { start: Math.round(min), end: Math.round(max) };
  if (settings.fractionalMode === 'error') {
    throw new M2SError('FRACTIONAL_GEOMETRY_UNSUPPORTED', 'Fractional geometry requires explicit voxel-center mode', context);
  }
  const start = Math.ceil(min - 0.5);
  const end = Math.ceil(max - 0.5);
  return { start, end: Math.max(start, end) };
}
