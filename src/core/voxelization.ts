import { diagnostic, M2SError, type Diagnostic, type DiagnosticContext } from './diagnostics.js';
import { LIMITS } from './limits.js';
import type { NormalizedElement, NormalizedModel } from './model.js';
import {
  BLOCK_PERMUTATION_VERSION,
  normalizePalette,
  permutationKey,
  validatePermutation,
  validateSize,
  validateStructure,
  type BlockPermutation,
  type StructureData,
} from './structure/index.js';
import { compareStrings, type Vec3 } from './types.js';
import { findComponents } from './voxelization/components.js';
import { candidateRange, scaleSettings, snapNearInteger, type AxisRange, type ScaleSettings } from './voxelization/scaling.js';
import type {
  ConversionReport,
  MaterialResolver,
  TieConflict,
  VoxelMaterial,
  VoxelizationOptions,
  VoxelizationResult,
} from './voxelization/types.js';

export type {
  ComponentReport,
  ConversionReport,
  MaterialResolver,
  TieConflict,
  VoxelMaterial,
  VoxelizationOptions,
  VoxelizationResult,
} from './voxelization/types.js';

interface ElementComputation {
  readonly element: NormalizedElement;
  readonly material: VoxelMaterial;
  readonly permutation: BlockPermutation;
  readonly key: string;
  readonly transformedMin: Vec3;
  readonly transformedMax: Vec3;
  readonly transformedSize: Vec3;
  readonly ranges: [AxisRange, AxisRange, AxisRange];
  candidateCount: number;
  readonly context: DiagnosticContext;
}

const AIR_PERMUTATION: BlockPermutation = Object.freeze({
  name: 'minecraft:air',
  states: Object.freeze({}),
  version: BLOCK_PERMUTATION_VERSION,
});
const MAX_CONFLICT_DIAGNOSTICS = 64;

function axisValue(values: readonly number[], axis: number): number {
  const value = values[axis];
  if (value === undefined) throw new M2SError('INTERNAL_ERROR', 'Axis value is missing');
  return value;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function sortedCounts(counts: ReadonlyMap<string, number>): Readonly<Record<string, number>> {
  return Object.fromEntries([...counts.entries()].sort(([left], [right]) => compareStrings(left, right)));
}

function increment(counts: Map<string, number>, key: string, amount: number): void {
  if (amount === 0) return;
  counts.set(key, (counts.get(key) ?? 0) + amount);
}

function resolveElements(
  model: NormalizedModel,
  resolver: MaterialResolver,
  settings: ScaleSettings,
): ElementComputation[] {
  const active = model.elements.filter((element) => element.export);
  if (active.length === 0) throw new M2SError('MODEL_EMPTY', 'No export-enabled elements are available for voxelization');
  if (settings.terrainMode === 'preserve' && active.some((element) => element.carve)) {
    throw new M2SError('CARVE_REQUIRES_MODE', 'Elements marked carve require terrainMode: carve');
  }
  const sorted = [...active].sort((left, right) => right.priority - left.priority || compareStrings(left.uuid, right.uuid));
  const uuids = new Set<string>();
  const computations = sorted.map((element): ElementComputation => {
    if (uuids.has(element.uuid)) throw new M2SError('DUPLICATE_UUID', `Duplicate element UUID ${element.uuid}`);
    uuids.add(element.uuid);
    if (!Number.isInteger(element.priority)) throw new M2SError('PRIORITY_INVALID', `Element ${element.uuid} priority must be an integer`);
    const context: DiagnosticContext = { elementUuid: element.uuid, groupPath: element.groupPath };
    const resolved = resolver(element, model);
    const permutation = settings.terrainMode === 'carve' && element.carve ? AIR_PERMUTATION : resolved.permutation;
    validatePermutation(permutation);
    const transformedMin: Vec3 = [
      element.bounds.min[0] * settings.scale,
      element.bounds.min[1] * settings.scale,
      element.bounds.min[2] * settings.scale,
    ];
    const transformedMax: Vec3 = [
      element.bounds.max[0] * settings.scale,
      element.bounds.max[1] * settings.scale,
      element.bounds.max[2] * settings.scale,
    ];
    if (![...transformedMin, ...transformedMax].every((value) => Number.isFinite(value))) {
      throw new M2SError('SCALE_FACTOR_INVALID', `Element ${element.uuid} has non-finite transformed coordinates`, context);
    }
    const transformedSize: Vec3 = [
      (element.bounds.max[0] - element.bounds.min[0]) * settings.scale,
      (element.bounds.max[1] - element.bounds.min[1]) * settings.scale,
      (element.bounds.max[2] - element.bounds.min[2]) * settings.scale,
    ];
    return {
      element,
      material: { permutation, role: resolved.role },
      permutation,
      key: permutationKey(permutation),
      transformedMin,
      transformedMax,
      transformedSize,
      ranges: [{ start: 0, end: 0 }, { start: 0, end: 0 }, { start: 0, end: 0 }],
      candidateCount: 0,
      context,
    };
  });
  if (settings.terrainMode === 'carve' && !computations.some((item) => item.element.carve || item.permutation.name === 'minecraft:air')) {
    throw new M2SError('CARVE_WITHOUT_TARGETS', 'Carve mode requires explicit carve or air elements');
  }
  return computations;
}

function computeRanges(computations: ElementComputation[], settings: ScaleSettings): {
  readonly size: Vec3;
  readonly offset: Vec3;
  readonly voxelVisits: number;
} {
  const globalMinimum: [number, number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  for (const computation of computations) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = axisValue(computation.transformedMin, axis);
      globalMinimum[axis] = Math.min(axisValue(globalMinimum, axis), value);
    }
  }
  const initialOffset: [number, number, number] = [0, 0, 0];
  for (let axis = 0; axis < 3; axis += 1) {
    const value = axisValue(globalMinimum, axis);
    if (!Number.isFinite(value)) throw new M2SError('GEOMETRY_INVALID', 'Unable to compute transformed model bounds');
    initialOffset[axis] = normalizeZero(-Math.floor(snapNearInteger(value, settings.tolerance)));
  }

  const candidateMinimum: [number, number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const candidateMaximum: [number, number, number] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  let voxelVisits = 0;
  for (const computation of computations) {
    let count = 1;
    for (let axis = 0; axis < 3; axis += 1) {
      const min = axisValue(computation.transformedMin, axis);
      const max = axisValue(computation.transformedMax, axis);
      const offset = axisValue(initialOffset, axis);
      const range = candidateRange(min + offset, max + offset, settings, computation.context);
      computation.ranges[axis] = range;
      const length = Math.max(0, range.end - range.start);
      count *= length;
      if (length > 0) {
        candidateMinimum[axis] = Math.min(axisValue(candidateMinimum, axis), range.start);
        candidateMaximum[axis] = Math.max(axisValue(candidateMaximum, axis), range.end);
      }
    }
    if (!Number.isSafeInteger(count)) throw new M2SError('LIMIT_VOXEL_VISITS', 'Element candidate count exceeds safe integer range');
    computation.candidateCount = count;
    voxelVisits += count;
  }
  if (!candidateMinimum.every((value) => Number.isFinite(value)) || !candidateMaximum.every((value) => Number.isFinite(value))) {
    const elements = computations.map((item) => item.element.uuid);
    throw new M2SError('GEOMETRY_LOST', 'Voxel-center sampling removed all geometry', { details: { elements } });
  }
  const size: [number, number, number] = [0, 0, 0];
  const offset: [number, number, number] = [0, 0, 0];
  for (let axis = 0; axis < 3; axis += 1) {
    const minimum = axisValue(candidateMinimum, axis);
    const maximum = axisValue(candidateMaximum, axis);
    const initial = axisValue(initialOffset, axis);
    size[axis] = maximum - minimum;
    offset[axis] = normalizeZero(initial - minimum);
  }
  validateSize(size);
  if (!Number.isSafeInteger(voxelVisits) || voxelVisits > LIMITS.maxVoxelVisits) {
    throw new M2SError('LIMIT_VOXEL_VISITS', 'Conversion exceeds the configured voxel-visit limit');
  }
  for (const computation of computations) {
    for (let axis = 0; axis < 3; axis += 1) {
      const range = computation.ranges[axis];
      if (range === undefined) throw new M2SError('INTERNAL_ERROR', 'Candidate range is missing');
      const minimum = axisValue(candidateMinimum, axis);
      range.start -= minimum;
      range.end -= minimum;
    }
  }
  return { size, offset, voxelVisits };
}

function chooseWinner(current: ElementComputation, candidate: ElementComputation): boolean {
  if (candidate.element.priority !== current.element.priority) return candidate.element.priority > current.element.priority;
  return compareStrings(candidate.key, current.key) < 0;
}

function buildStructure(
  computations: ElementComputation[],
  size: Vec3,
  diagnostics: Diagnostic[],
): {
  readonly structure: StructureData;
  readonly candidateCounts: Uint32Array;
  readonly winCounts: Uint32Array;
  readonly overlaps: number;
  readonly tiedConflictCount: number;
  readonly tiedConflicts: readonly TieConflict[];
  readonly occupied: number;
  readonly explicitAir: number;
  readonly written: number;
  readonly scratch: Uint8Array;
} {
  const volume = validateSize(size);
  const cells = new Int32Array(volume);
  cells.fill(-1);
  const scratch = new Uint8Array(volume);
  const candidateCounts = new Uint32Array(computations.length);
  const winCounts = new Uint32Array(computations.length);
  const tiedConflicts: TieConflict[] = [];
  let tiedConflictCount = 0;
  let overlaps = 0;
  const [sizeX, sizeY, sizeZ] = size;

  computations.forEach((computation, elementIndex) => {
    const [xRange, yRange, zRange] = computation.ranges;
    for (let x = xRange.start; x < xRange.end; x += 1) {
      for (let y = yRange.start; y < yRange.end; y += 1) {
        for (let z = zRange.start; z < zRange.end; z += 1) {
          if (x < 0 || y < 0 || z < 0 || x >= sizeX || y >= sizeY || z >= sizeZ) {
            throw new M2SError('GEOMETRY_BOUNDS_INVALID', `Element ${computation.element.uuid} exceeds local structure bounds`, computation.context);
          }
          const index = (x * sizeY + y) * sizeZ + z;
          candidateCounts[elementIndex] = (candidateCounts[elementIndex] ?? 0) + 1;
          const currentIndex = cells[index];
          if (currentIndex === undefined) throw new M2SError('INTERNAL_ERROR', 'Voxel cell is missing');
          if (currentIndex < 0) {
            cells[index] = elementIndex;
            continue;
          }
          if (scratch[index] === 0) {
            scratch[index] = 1;
            overlaps += 1;
          }
          const current = computations[currentIndex];
          if (current === undefined) throw new M2SError('INTERNAL_ERROR', 'Winning element is missing');
          const tied = current.element.priority === computation.element.priority && current.key !== computation.key;
          const candidateWins = chooseWinner(current, computation);
          if (tied) {
            tiedConflictCount += 1;
            if (tiedConflicts.length < MAX_CONFLICT_DIAGNOSTICS) {
              const conflict: TieConflict = {
                index,
                position: [x, y, z],
                priority: computation.element.priority,
                elements: [current.element.uuid, computation.element.uuid],
                chosen: candidateWins ? computation.element.uuid : current.element.uuid,
              };
              tiedConflicts.push(conflict);
              diagnostics.push(diagnostic('warning', 'MATERIAL_PRIORITY_TIE', `Equal-priority materials conflict at ${x},${y},${z}; selected ${conflict.chosen}`, {
                elementUuid: computation.element.uuid,
                groupPath: computation.element.groupPath,
                details: { index, elements: conflict.elements, chosen: conflict.chosen },
              }));
            }
          }
          if (candidateWins) cells[index] = elementIndex;
        }
      }
    }
  });

  const used = new Map<string, BlockPermutation>();
  for (const elementIndex of cells) {
    if (elementIndex < 0) continue;
    const computation = computations[elementIndex];
    if (computation === undefined) throw new M2SError('INTERNAL_ERROR', 'Winning element is missing');
    winCounts[elementIndex] = (winCounts[elementIndex] ?? 0) + 1;
    used.set(computation.key, computation.permutation);
  }
  const normalized = normalizePalette([...used.values()]);
  const paletteIndices = new Map<string, number>();
  normalized.palette.forEach((permutation, index) => paletteIndices.set(permutationKey(permutation), index));
  const elementPaletteIndices = new Int32Array(computations.length);
  elementPaletteIndices.fill(-1);
  computations.forEach((computation, index) => {
    if (used.has(computation.key)) elementPaletteIndices[index] = paletteIndices.get(computation.key) ?? -2;
  });

  let occupied = 0;
  let explicitAir = 0;
  let written = 0;
  for (let index = 0; index < cells.length; index += 1) {
    const elementIndex = cells[index];
    if (elementIndex === undefined || elementIndex < 0) {
      cells[index] = -1;
      continue;
    }
    const paletteIndex = elementPaletteIndices[elementIndex];
    if (paletteIndex === undefined || paletteIndex < 0) throw new M2SError('STRUCTURE_INDEX_INVALID', 'Winning material has no palette entry');
    const permutation = normalized.palette[paletteIndex];
    if (permutation === undefined) throw new M2SError('STRUCTURE_INDEX_INVALID', 'Winning palette entry is missing');
    cells[index] = paletteIndex;
    written += 1;
    if (permutation.name === 'minecraft:air') explicitAir += 1;
    else occupied += 1;
  }
  const secondary = new Int32Array(volume);
  secondary.fill(-1);
  const structure: StructureData = {
    formatVersion: 1,
    size,
    primary: cells,
    secondary,
    palette: normalized.palette,
    entities: [],
    blockPositionData: {},
    worldOrigin: [0, 0, 0],
  };
  validateStructure(structure);
  return {
    structure,
    candidateCounts,
    winCounts,
    overlaps,
    tiedConflictCount,
    tiedConflicts,
    occupied,
    explicitAir,
    written,
    scratch,
  };
}

export function voxelize(
  model: NormalizedModel,
  options: VoxelizationOptions,
  resolver: MaterialResolver,
): VoxelizationResult {
  if (typeof resolver !== 'function') throw new M2SError('MATERIAL_RESOLVER_INVALID', 'A material resolver function is required');
  const active = model.elements.filter((element) => element.export);
  if (active.length === 0) throw new M2SError('MODEL_EMPTY', 'No export-enabled elements are available for voxelization');
  const settings = scaleSettings(active, options);
  const computations = resolveElements(model, resolver, settings);
  const { size, offset, voxelVisits } = computeRanges(computations, settings);
  const diagnostics: Diagnostic[] = [];
  const built = buildStructure(computations, size, diagnostics);
  const anchor: Vec3 = [
    normalizeZero(settings.origin[0] * settings.scale + offset[0]),
    normalizeZero(settings.origin[1] * settings.scale + offset[1]),
    normalizeZero(settings.origin[2] * settings.scale + offset[2]),
  ];
  const groundLevel = options.groundLevel ?? Math.min(Math.max(Math.round(anchor[1]), 0), size[1] - 1);
  if (!Number.isInteger(groundLevel) || groundLevel < 0 || groundLevel >= size[1]) {
    throw new M2SError('GROUND_LEVEL_INVALID', 'groundLevel must be an integer inside the structure Y dimension');
  }
  for (let axis = 0; axis < 3; axis += 1) {
    const value = anchor[axis];
    const dimension = size[axis];
    if (value !== undefined && dimension !== undefined && (value < 0 || value > dimension)) {
      diagnostics.push(diagnostic('warning', 'ANCHOR_OUTSIDE_STRUCTURE', 'The transformed anchor lies outside the structure bounds', {
        details: { anchor, dimensions: size },
      }));
      break;
    }
  }

  const coveredElements: string[] = [];
  const disappearingElements: string[] = [];
  const thinElements: string[] = [];
  const materialCounts = new Map<string, number>();
  const roleCounts = new Map<string, number>();
  let lostClaims = 0;
  computations.forEach((computation, index) => {
    const candidates = built.candidateCounts[index] ?? 0;
    const wins = built.winCounts[index] ?? 0;
    lostClaims += candidates - wins;
    increment(materialCounts, computation.key, wins);
    increment(roleCounts, computation.material.role, wins);
    if (candidates === 0) {
      disappearingElements.push(computation.element.uuid);
      diagnostics.push(diagnostic('warning', 'ELEMENT_DISAPPEARED', `Element ${computation.element.uuid} disappeared during voxel-center sampling`, computation.context));
    } else if (wins === 0) {
      coveredElements.push(computation.element.uuid);
      diagnostics.push(diagnostic('warning', 'ELEMENT_COVERED', `Element ${computation.element.uuid} lost every voxel to higher-priority geometry`, computation.context));
    }
    const thinTransform = computation.transformedSize.some((value) => value < 1 - settings.tolerance);
    const thinVoxels = computation.ranges.some((range) => range.end - range.start === 1);
    if (thinTransform || thinVoxels) {
      thinElements.push(computation.element.uuid);
      diagnostics.push(diagnostic('warning', 'THIN_GEOMETRY', `Element ${computation.element.uuid} is thin or below one-block resolution`, {
        ...computation.context,
        details: { transformedSize: computation.transformedSize },
      }));
    }
  });
  const components = findComponents(built.structure.primary, built.structure.palette, size, groundLevel, built.scratch);
  const floatingComponents = components.filter((component) => !component.touchesGround).length;
  for (const component of components) {
    if (!component.touchesGround) {
      diagnostics.push(diagnostic('warning', 'FLOATING_COMPONENT', `Component ${component.id} does not touch ground level ${groundLevel}`, {
        details: { component },
      }));
    }
  }
  const report: ConversionReport = {
    sourceOrigin: settings.origin,
    sourceOffset: offset,
    transformedAnchor: anchor,
    groundLevel,
    dimensions: size,
    occupied: built.occupied,
    empty: validateSize(size) - built.written,
    explicitAir: built.explicitAir,
    written: built.written,
    overlaps: built.overlaps,
    lostClaims,
    tiedConflictCount: built.tiedConflictCount,
    tiedConflicts: built.tiedConflicts,
    coveredElements,
    disappearingElements,
    thinElements,
    components,
    floatingComponents,
    materialDistribution: sortedCounts(materialCounts),
    roleDistribution: sortedCounts(roleCounts),
    paletteComplexity: built.structure.palette.length,
    voxelVisits,
  };
  return { structure: built.structure, report, diagnostics };
}
