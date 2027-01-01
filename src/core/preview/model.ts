import { M2SError } from '../diagnostics.js';
import { LIMITS } from '../limits.js';
import {
  decodeStructure,
  indexForPosition,
  permutationKey,
  type BlockPermutation,
  type StructureData,
} from '../structure/index.js';
import type { Vec3 } from '../types.js';
import { assertPreviewColor, resolveBlockColor } from './colors.js';
import type {
  CanonicalPreviewView,
  NormalizedPreviewOptions,
  PreviewCell,
  PreviewConflict,
  PreviewLayer,
  PreviewMaterial,
  PreviewModel,
  PreviewOptions,
  PreviewView,
} from './types.js';

const DEFAULT_CELL_SIZE = 20;
const DEFAULT_PADDING = 16;
const DEFAULT_TITLE = 'Minecraft structure preview';

/**
 * Validate the preview allocation independently of the structure decoder's limits.
 * This is called before any preview layer, cell, or HTML data array is allocated.
 */
export function assertPreviewSize(size: readonly number[]): number {
  if (size.length !== 3 || size.some((value) => !Number.isInteger(value) || value <= 0)) {
    throw new M2SError('PREVIEW_SIZE_INVALID', 'Preview dimensions must be three positive integers');
  }
  const x = size[0];
  const y = size[1];
  const z = size[2];
  if (x === undefined || y === undefined || z === undefined) {
    throw new M2SError('PREVIEW_SIZE_INVALID', 'Preview dimensions are incomplete');
  }
  const volume = x * y * z;
  if (!Number.isSafeInteger(volume) || volume > LIMITS.maxPreviewCells) {
    throw new M2SError('LIMIT_PREVIEW_CELLS', 'Structure exceeds the configured preview-cell limit', {
      details: { size: [x, y, z], volume, limit: LIMITS.maxPreviewCells },
    });
  }
  return volume;
}

/** Inverse of the structure codec's Z-fastest, then Y, then X index layout. */
export function positionForIndex(size: Vec3, index: number): Vec3 {
  const [, sizeY, sizeZ] = size;
  if (!Number.isInteger(index)) {
    throw new M2SError('PREVIEW_POSITION_INVALID', 'Preview position index is invalid');
  }
  const volume = assertPreviewSize(size);
  if (index < 0 || index >= volume) {
    throw new M2SError('PREVIEW_POSITION_INVALID', `Preview index ${index} is outside the structure`);
  }
  const z = index % sizeZ;
  const y = Math.floor(index / sizeZ) % sizeY;
  const x = Math.floor(index / (sizeY * sizeZ));
  return [x, y, z];
}

/** Expose the codec's indexing convention to preview consumers without duplicating it. */
export function previewIndexForPosition(size: Vec3, x: number, y: number, z: number): number {
  return indexForPosition(size, x, y, z);
}

function canonicalView(view: PreviewView | undefined): CanonicalPreviewView {
  switch (view ?? 'isometric') {
    case 'top': return 'top';
    case 'front': return 'front';
    case 'side': return 'side';
    case 'isometric': return 'isometric';
    case 'layer':
    case 'y':
    case 'y-layer': return 'layer';
    default: throw new M2SError('PREVIEW_VIEW_INVALID', `Unknown preview view: ${String(view)}`);
  }
}

function finiteOption(value: number, name: string, allowZero: boolean): number {
  if (!Number.isFinite(value) || (allowZero ? value < 0 : value <= 0)) {
    throw new M2SError('PREVIEW_OPTION_INVALID', `${name} must be a finite ${allowZero ? 'nonnegative' : 'positive'} number`);
  }
  return value;
}

function vector(value: readonly number[], name: string): Vec3 {
  if (value.length !== 3 || !value.every((component) => Number.isFinite(component))) {
    throw new M2SError('PREVIEW_OPTION_INVALID', `${name} must contain three finite numbers`);
  }
  const x = value[0];
  const y = value[1];
  const z = value[2];
  if (x === undefined || y === undefined || z === undefined) {
    throw new M2SError('PREVIEW_OPTION_INVALID', `${name} is incomplete`);
  }
  return [x, y, z];
}

function layerNumber(options: PreviewOptions, size: Vec3): number {
  const value = options.layer ?? options.yLayer ?? 0;
  const sizeY = size[1];
  if (!Number.isInteger(value) || value < 0 || value >= sizeY) {
    throw new M2SError('PREVIEW_LAYER_INVALID', `Preview layer must be an integer from 0 to ${sizeY - 1}`);
  }
  return value;
}

function groundNumber(options: PreviewOptions, size: Vec3): { readonly enabled: boolean; readonly level: number } {
  const option = options.ground;
  const level = typeof option === 'number' ? option : options.groundLevel ?? 0;
  const sizeY = size[1];
  if (!Number.isInteger(level) || level < 0 || level >= sizeY) {
    throw new M2SError('PREVIEW_GROUND_INVALID', 'Preview ground level must be an integer inside the structure Y dimension');
  }
  const enabled = typeof option === 'number'
    ? true
    : typeof option === 'boolean'
      ? option
      : options.showGround ?? options.groundLevel !== undefined;
  return { enabled, level };
}

function anchorNumber(options: PreviewOptions): { readonly enabled: boolean; readonly position: Vec3 } {
  const option = options.anchor;
  const supplied = Array.isArray(option) ? option as Vec3 : options.anchorPosition;
  const position = vector(supplied ?? [0, 0, 0], 'Preview anchor');
  const enabled = typeof option === 'boolean'
    ? option
    : option !== undefined
      ? true
      : options.showAnchor ?? options.anchorPosition !== undefined;
  return { enabled, position };
}

function conflictNumbers(options: PreviewOptions, size: Vec3): {
  readonly enabled: boolean;
  readonly positions: readonly Vec3[];
} {
  const option = options.conflicts;
  const supplied = options.conflictPositions ?? (Array.isArray(option) ? option as readonly Vec3[] : []);
  const unique = new Map<number, Vec3>();
  for (const entry of supplied) {
    const position = vector(entry, 'Preview conflict position');
    if (!position.every((component) => Number.isInteger(component))) {
      throw new M2SError('PREVIEW_CONFLICT_INVALID', 'Preview conflict positions must be integers');
    }
    const [x, y, z] = position;
    const [sizeX, sizeY, sizeZ] = size;
    if (x < 0 || y < 0 || z < 0 || x >= sizeX || y >= sizeY || z >= sizeZ) {
      throw new M2SError('PREVIEW_CONFLICT_INVALID', `Preview conflict position ${x},${y},${z} is outside the structure`);
    }
    const index = indexForPosition(size, x, y, z);
    unique.set(index, position);
  }
  const positions = [...unique.entries()].sort(([left], [right]) => left - right).map(([, position]) => position);
  const enabled = typeof option === 'boolean'
    ? option
    : Array.isArray(option)
      ? true
      : options.showConflicts ?? options.conflictPositions !== undefined;
  return { enabled, positions };
}

/** Normalize and validate all render options after the decoded size is known. */
export function normalizePreviewOptions(options: PreviewOptions, size: Vec3): NormalizedPreviewOptions {
  const ground = groundNumber(options, size);
  const anchor = anchorNumber(options);
  const conflicts = conflictNumbers(options, size);
  const colors = options.colors ?? {};
  for (const color of Object.values(colors)) assertPreviewColor(color);
  return {
    view: canonicalView(options.view),
    layer: layerNumber(options, size),
    cellSize: finiteOption(options.cellSize ?? DEFAULT_CELL_SIZE, 'Preview cellSize', false),
    padding: finiteOption(options.padding ?? DEFAULT_PADDING, 'Preview padding', true),
    grid: options.grid ?? options.showGrid ?? false,
    boundingBox: options.boundingBox ?? options.showBoundingBox ?? false,
    ground: ground.enabled,
    groundLevel: ground.level,
    anchor: anchor.enabled,
    anchorPosition: anchor.position,
    conflicts: conflicts.enabled,
    conflictPositions: conflicts.positions,
    layerFilter: options.layerFilter ?? false,
    colors,
    title: options.title ?? DEFAULT_TITLE,
  };
}

interface CellSource {
  readonly size: Vec3;
  readonly primary: Int32Array;
  readonly secondary: Int32Array;
  readonly palette: readonly PreviewMaterial[];
}

function materialAt(palette: readonly PreviewMaterial[], index: number): PreviewMaterial | null {
  if (index < 0) return null;
  const material = palette[index];
  if (material === undefined) throw new M2SError('STRUCTURE_INDEX_INVALID', `Preview palette index ${index} is missing`);
  return material;
}

function makeCell(source: CellSource, index: number, conflict: boolean): PreviewCell {
  const primaryIndex = source.primary[index];
  const secondaryIndex = source.secondary[index];
  if (primaryIndex === undefined || secondaryIndex === undefined) {
    throw new M2SError('STRUCTURE_LAYER_LENGTH', 'Preview block layer entry is missing');
  }
  const position = positionForIndex(source.size, index);
  const [x, y, z] = position;
  const primary = materialAt(source.palette, primaryIndex);
  const secondary = materialAt(source.palette, secondaryIndex);
  const visible = primary ?? secondary;
  const paletteIndex = primary?.paletteIndex ?? secondary?.paletteIndex ?? -1;
  const permutation = visible?.permutation ?? null;
  return {
    index,
    position,
    x,
    y,
    z,
    primaryIndex,
    secondaryIndex,
    paletteIndex,
    permutation,
    blockName: permutation?.name ?? null,
    color: visible?.color ?? 'transparent',
    primaryColor: primary?.color ?? null,
    secondaryColor: secondary?.color ?? null,
    transparent: visible === null,
    air: permutation?.name === 'minecraft:air',
    conflict,
  };
}

/** Return any position, including a synthetic transparent `-1`/`-1` cell. */
export function getPreviewCell(model: PreviewModel, index: number): PreviewCell {
  return makeCell(model, index, model.conflictIndices.has(index));
}

interface MutableLayer {
  y: number;
  cells: number;
  occupied: number;
  written: number;
  empty: number;
  explicitAir: number;
}

function isAir(permutation: BlockPermutation | null): boolean {
  return permutation?.name === 'minecraft:air';
}

/**
 * Decode a binary `.mcstructure` and build a deterministic, CPU-only preview model.
 * No writer, voxelizer, filesystem, network, or browser state is consulted.
 */
export function decodePreview(bytes: Uint8Array, options: PreviewOptions = {}): PreviewModel {
  if (!(bytes instanceof Uint8Array)) {
    throw new M2SError('PREVIEW_INPUT_INVALID', 'Preview input must be a .mcstructure Uint8Array');
  }
  let structure: StructureData;
  try {
    structure = decodeStructure(bytes);
  } catch (error) {
    // The current structure and preview volume limits are equal. Preserve the
    // preview-specific diagnostic when the decoder rejects an excessive volume.
    if (error instanceof M2SError && error.code === 'LIMIT_STRUCTURE_VOLUME') {
      throw new M2SError('LIMIT_PREVIEW_CELLS', 'Structure exceeds the configured preview-cell limit', {}, { cause: error });
    }
    throw error;
  }
  const volume = assertPreviewSize(structure.size);
  let claimed = 0;
  for (let i=0; i<volume; i++) {
    if (structure.primary[i] === -1 && structure.secondary[i] === -1) continue;
    if (++claimed > LIMITS.maxPreviewWritten) throw new M2SError("LIMIT_PREVIEW_WRITTEN","Preview exceeds 32,768 written positions");
  }
  const normalized = normalizePreviewOptions(options, structure.size);
  const [sizeX, sizeY, sizeZ] = structure.size;

  // All allocations below are dominated by the already-checked preview volume.
  const basePalette: PreviewMaterial[] = structure.palette.map((permutation, paletteIndex) => {
    const resolved = resolveBlockColor(permutation, normalized.colors);
    return {
      paletteIndex,
      permutation,
      key: permutationKey(permutation),
      name: permutation.name,
      color: resolved.color,
      fallback: resolved.fallback,
      count: 0,
      secondaryCount: 0,
    };
  });
  const visibleCounts = new Uint32Array(basePalette.length);
  const secondaryCounts = new Uint32Array(basePalette.length);
  const cells: PreviewCell[] = [];
  const conflicts: PreviewConflict[] = [];
  const layers: MutableLayer[] = Array.from({ length: sizeY }, (_, y) => ({
    y,
    cells: sizeX * sizeZ,
    occupied: 0,
    written: 0,
    empty: 0,
    explicitAir: 0,
  }));
  let occupied = 0;
  let written = 0;
  let empty = 0;
  let explicitAir = 0;
  let primaryCount = 0;
  let secondaryCount = 0;
  let primaryOccupied = 0;
  let secondaryOccupied = 0;

  for (let index = 0; index < volume; index += 1) {
    const primaryIndex = structure.primary[index];
    const secondaryIndex = structure.secondary[index];
    if (primaryIndex === undefined || secondaryIndex === undefined) {
      throw new M2SError('STRUCTURE_LAYER_LENGTH', 'Decoded block layer entry is missing');
    }
    const primaryPermutation = primaryIndex < 0 ? null : structure.palette[primaryIndex] ?? null;
    const secondaryPermutation = secondaryIndex < 0 ? null : structure.palette[secondaryIndex] ?? null;
    if ((primaryIndex >= 0 && primaryPermutation === null) || (secondaryIndex >= 0 && secondaryPermutation === null)) {
      throw new M2SError('STRUCTURE_INDEX_INVALID', 'Decoded block palette reference is missing');
    }
    const visiblePermutation = primaryPermutation ?? secondaryPermutation;
    const position = positionForIndex(structure.size, index);
    const y = position[1];
    const layer = layers[y];
    if (layer === undefined) throw new M2SError('INTERNAL_ERROR', 'Preview Y layer is missing');
    const hasPrimary = primaryIndex >= 0;
    const hasSecondary = secondaryIndex >= 0;
    const isWritten = hasPrimary || hasSecondary;
    const air = isAir(visiblePermutation);
    const isOccupied = isWritten && !air;
    const conflict = hasPrimary && hasSecondary && primaryPermutation !== null && secondaryPermutation !== null
      && permutationKey(primaryPermutation) !== permutationKey(secondaryPermutation);

    if (hasPrimary) {
      primaryCount += 1;
      if (!isAir(primaryPermutation)) primaryOccupied += 1;
    }
    if (hasSecondary) {
      secondaryCount += 1;
      if (!isAir(secondaryPermutation)) secondaryOccupied += 1;
      secondaryCounts[secondaryIndex] = (secondaryCounts[secondaryIndex] ?? 0) + 1;
    }
    if (visiblePermutation !== null) {
      const visibleIndex = hasPrimary ? primaryIndex : secondaryIndex;
      visibleCounts[visibleIndex] = (visibleCounts[visibleIndex] ?? 0) + 1;
    }
    if (isWritten) {
      written += 1;
      layer.written += 1;
      cells.push(makeCell({ size: structure.size, primary: structure.primary, secondary: structure.secondary, palette: basePalette }, index, conflict));
    } else {
      empty += 1;
      layer.empty += 1;
    }
    if (isOccupied) {
      occupied += 1;
      layer.occupied += 1;
    }
    if (air) {
      explicitAir += 1;
      layer.explicitAir += 1;
    }
    if (conflict) {
      conflicts.push({
        index,
        position,
        primaryIndex,
        secondaryIndex,
        reason: 'Different primary and secondary block permutations occupy this position',
      });
    }
  }

  const palette = basePalette.map((material, index) => ({
    ...material,
    count: visibleCounts[index] ?? 0,
    secondaryCount: secondaryCounts[index] ?? 0,
  }));
  const conflictIndices = new Set(conflicts.map((conflict) => conflict.index));
  const previewLayers: PreviewLayer[] = layers.map((layer) => ({ ...layer }));
  return {
    size: structure.size,
    worldOrigin: structure.worldOrigin,
    primary: structure.primary,
    secondary: structure.secondary,
    palette,
    cells,
    occupiedCells: cells,
    counts: {
      cells: volume,
      occupied,
      written,
      empty,
      transparent: empty,
      explicitAir,
      primary: primaryCount,
      secondary: secondaryCount,
      primaryOccupied,
      secondaryOccupied,
      conflicts: conflicts.length,
    },
    layers: previewLayers,
    conflicts,
    conflictIndices,
    options: normalized,
    anchor: normalized.anchorPosition,
    groundLevel: normalized.groundLevel,
  };
}

/** Resolve the conflict markers selected by the normalized options. */
export function selectedPreviewConflicts(model: PreviewModel): readonly PreviewConflict[] {
  if (!model.options.conflicts) return [];
  if (model.options.conflictPositions.length === 0) return model.conflicts;
  return model.options.conflictPositions.map((position) => {
    const [x, y, z] = position;
    const index = indexForPosition(model.size, x, y, z);
    const primaryIndex = model.primary[index] ?? -1;
    const secondaryIndex = model.secondary[index] ?? -1;
    return {
      index,
      position,
      primaryIndex,
      secondaryIndex,
      reason: 'Caller-supplied preview conflict position',
    };
  });
}
