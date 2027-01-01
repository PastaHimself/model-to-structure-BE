import { describe, expect, it } from 'vitest';
import { M2SError } from '../../src/core/diagnostics.js';
import { encodeStructure } from '../../src/core/structure/index.js';
import { LIMITS } from '../../src/core/limits.js';
import { blockNameAt, convert, makeElement } from '../helpers/voxel-fixtures.js';

function expectCode(operation: () => unknown, code: string): void {
  try {
    operation();
    throw new Error(`Expected ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(M2SError);
    expect((error as M2SError).code).toBe(code);
  }
}

describe('deterministic voxelization', () => {
  it('uses exact half-open bounds for grid-aligned geometry', () => {
    const one = convert([makeElement('one', [0, 0, 0], [1, 1, 1])], { unitsPerBlock: 1 });
    expect(one.structure.size).toEqual([1, 1, 1]);
    expect(one.report.occupied).toBe(1);
    expect(one.report.voxelVisits).toBe(1);

    const four = convert([makeElement('four', [0, 0, 0], [4, 4, 4])], { unitsPerBlock: 1 });
    expect(four.structure.size).toEqual([4, 4, 4]);
    expect(four.report.occupied).toBe(64);
    expect(four.report.voxelVisits).toBe(64);
  });

  it('supports the default unit convention, target height, and uniform scale exclusively', () => {
    const standard = convert([makeElement('standard', [0, 0, 0], [16, 16, 16])]);
    expect(standard.structure.size).toEqual([1, 1, 1]);

    const targeted = convert([makeElement('target', [0, 0, 0], [1, 2, 1])], { targetHeight: 4 });
    expect(targeted.structure.size).toEqual([2, 4, 2]);
    expect(targeted.report.occupied).toBe(16);

    const scaled = convert([makeElement('scaled', [0, 0, 0], [16, 16, 16])], { uniformScale: 2 });
    expect(scaled.structure.size).toEqual([2, 2, 2]);
    expect(scaled.report.occupied).toBe(8);

    expectCode(() => convert([makeElement('exclusive', [0, 0, 0], [1, 1, 1])], { unitsPerBlock: 1, targetHeight: 2 }), 'SCALE_OPTIONS_EXCLUSIVE');
    for (const options of [{ unitsPerBlock: 0 }, { unitsPerBlock: Number.NaN }, { targetHeight: -1 }, { uniformScale: Number.POSITIVE_INFINITY }]) {
      expectCode(() => convert([makeElement('factor', [0, 0, 0], [1, 1, 1])], options), 'SCALE_FACTOR_INVALID');
    }
  });

  it('normalizes negative coordinates and reports origin, offset, anchor, and ground', () => {
    const elements = [
      makeElement('trunk', [0, 0, 0], [1, 9, 1], 10, 'trunk'),
      makeElement('canopy', [-3, 4, -3], [4, 6, 4], 0, 'leaves'),
    ];
    const result = convert(elements, { unitsPerBlock: 1 });
    expect(result.structure.size).toEqual([7, 9, 7]);
    expect(result.report.sourceOrigin).toEqual([0, 0, 0]);
    expect(result.report.sourceOffset).toEqual([3, 0, 3]);
    expect(result.report.transformedAnchor).toEqual([3, 0, 3]);
    expect(result.report.groundLevel).toBe(0);
    expect(result.report.dimensions).toEqual([7, 9, 7]);

    const shifted = convert(elements, { unitsPerBlock: 1, origin: [1, 2, 3], groundLevel: 5 });
    expect(shifted.report.sourceOrigin).toEqual([1, 2, 3]);
    expect(shifted.report.transformedAnchor).toEqual([4, 2, 6]);
    expect(shifted.report.groundLevel).toBe(5);
  });

  it('uses voxel centers for fractional geometry and reports lost or thin elements', () => {
    const fractional = convert([makeElement('fraction', [0.2, 0, 0], [0.8, 1, 1])], { unitsPerBlock: 1 });
    expect(fractional.report.occupied).toBe(1);
    expect(fractional.report.thinElements).toContain('fraction');

    const mixed = convert([
      makeElement('base', [0, 0, 0], [2, 1, 2]),
      makeElement('thin', [0.6, 0, 0], [0.8, 1, 1], 1, 'trunk'),
    ], { unitsPerBlock: 1 });
    expect(mixed.report.disappearingElements).toContain('thin');
    expect(mixed.report.occupied).toBe(4);
    expect(mixed.diagnostics.some((item) => item.code === 'ELEMENT_DISAPPEARED')).toBe(true);

    expectCode(() => convert([makeElement('thin-only', [0.6, 0, 0], [0.8, 1, 1])], { unitsPerBlock: 1 }), 'GEOMETRY_LOST');
    expectCode(() => convert([makeElement('fraction', [0.2, 0, 0], [0.8, 1, 1])], { unitsPerBlock: 1, fractionalMode: 'error' }), 'FRACTIONAL_GEOMETRY_UNSUPPORTED');
  });

  it('resolves overlaps by priority independent of element order', () => {
    const low = makeElement('a-low', [0, 0, 0], [1, 1, 1], 0, 'leaves');
    const high = makeElement('b-high', [0, 0, 0], [1, 1, 1], 10, 'trunk');
    const first = convert([low, high], { unitsPerBlock: 1 });
    const reversed = convert([high, low], { unitsPerBlock: 1 });
    expect(blockNameAt(first, 0)).toBe('minecraft:oak_log');
    expect(first.report.overlaps).toBe(1);
    expect(first.report.coveredElements).toContain('a-low');
    expect(encodeStructure(first.structure)).toEqual(encodeStructure(reversed.structure));
  });

  it('emits deterministic diagnostics for equal-priority material conflicts', () => {
    const stone = makeElement('a-stone', [0, 0, 0], [1, 1, 1], 5, 'stone');
    const trunk = makeElement('b-trunk', [0, 0, 0], [1, 1, 1], 5, 'trunk');
    const first = convert([stone, trunk], { unitsPerBlock: 1 });
    const reversed = convert([trunk, stone], { unitsPerBlock: 1 });
    expect(first.report.tiedConflictCount).toBe(1);
    const winner = makeElement('z-winner', [0, 0, 0], [1, 1, 1], 6, 'leaves');
    expect(convert([stone, trunk, winner], { unitsPerBlock: 1 }).report.tiedConflictCount).toBe(0);
    expect(first.diagnostics.some((item) => item.code === 'MATERIAL_PRIORITY_TIE')).toBe(true);
    expect(blockNameAt(first, 0)).toBe('minecraft:oak_log');
    expect(encodeStructure(first.structure)).toEqual(encodeStructure(reversed.structure));

    const sameA = makeElement('a', [0, 0, 0], [1, 1, 1], 5, 'stone');
    const sameB = makeElement('b', [0, 0, 0], [1, 1, 1], 5, 'stone');
    expect(convert([sameA, sameB], { unitsPerBlock: 1 }).report.tiedConflictCount).toBe(0);
  });

  it('distinguishes untouched positions, explicit air, and explicit-only carving', () => {
    const separated = convert([
      makeElement('left', [0, 0, 0], [1, 1, 1]),
      makeElement('right', [2, 0, 0], [3, 1, 1]),
    ], { unitsPerBlock: 1 });
    expect(separated.structure.size).toEqual([3, 1, 1]);
    expect(separated.report.empty).toBe(1);
    expect(separated.structure.primary[1]).toBe(-1);

    const air = convert([
      makeElement('base', [0, 0, 0], [2, 1, 1]),
      makeElement('air', [1, 0, 0], [2, 1, 1], 10, 'air'),
    ], { unitsPerBlock: 1 });
    expect(air.report.occupied).toBe(1);
    expect(air.report.explicitAir).toBe(1);
    expect(air.report.empty).toBe(0);
    expect(blockNameAt(air, 1)).toBe('minecraft:air');

    const carveElements = [
      makeElement('carve-left', [0, 0, 0], [1, 1, 1], 0, 'stone', { carve: true }),
      makeElement('carve-right', [2, 0, 0], [3, 1, 1], 0, 'stone', { carve: true }),
    ];
    const carved = convert(carveElements, { unitsPerBlock: 1, terrainMode: 'carve' });
    expect(carved.report.explicitAir).toBe(2);
    expect(carved.report.empty).toBe(1);
    expect(carved.structure.primary[1]).toBe(-1);
    expectCode(() => convert(carveElements, { unitsPerBlock: 1 }), 'CARVE_REQUIRES_MODE');
    expectCode(() => convert([makeElement('base', [0, 0, 0], [1, 1, 1])], { unitsPerBlock: 1, terrainMode: 'carve' }), 'CARVE_WITHOUT_TARGETS');
  });

  it('reports six-face connected components and floating geometry', () => {
    const result = convert([
      makeElement('ground-a', [0, 0, 0], [1, 1, 1]),
      makeElement('ground-b', [1, 0, 0], [2, 1, 1]),
      makeElement('floating', [0, 2, 0], [1, 3, 1]),
    ], { unitsPerBlock: 1 });
    expect(result.report.components).toHaveLength(2);
    expect(result.report.floatingComponents).toBe(1);
    expect(result.report.components[0]?.touchesGround).toBe(true);
    expect(result.report.components[1]?.touchesGround).toBe(false);
    expect(result.diagnostics.some((item) => item.code === 'FLOATING_COMPONENT')).toBe(true);
  });

  it('enforces dimension and voxel-visit limits before allocation', () => {
    expectCode(() => convert([makeElement('wide', [0, 0, 0], [65, 1, 1])], { unitsPerBlock: 1 }), 'LIMIT_STRUCTURE_DIMENSION');
    const elements = Array.from({ length: 34 }, (_, index) => (
      makeElement(`dense-${String(index).padStart(2, '0')}`, [0, 0, 0], [64, 256, 64])
    ));
    expectCode(() => convert(elements, { unitsPerBlock: 1 }), 'LIMIT_VOXEL_VISITS');
    expect(LIMITS.maxStructureVolume).toBe(1_048_576);
  });
});
