import nbt from 'prismarine-nbt';
import { describe, expect, it } from 'vitest';
import { M2SError } from '../../src/core/diagnostics.js';
import { convertBbmodel, type EngineConversionResult } from '../../src/core/engine.js';
import { asArray, asRecord } from '../../src/core/importer/validation.js';
import { createMaterialResolver } from '../../src/core/materials/index.js';
import { decodeStructure, indexForPosition } from '../../src/core/structure/index.js';
import type { MaterialResolver } from '../../src/core/voxelization.js';
import { readPineInput } from '../helpers/pine-fixtures.js';

const TRUNK_UUID = 'a0000000-0000-4000-8000-000000000001';
const oakMaterialResolver = createMaterialResolver({ preset: 'oak' });
const spruceMaterialResolver = createMaterialResolver({ preset: 'spruce' });

function convert(input: unknown = readPineInput(), resolver: MaterialResolver = oakMaterialResolver): EngineConversionResult {
  return convertBbmodel(input, { unitsPerBlock: 1 }, resolver);
}

function blockCount(result: EngineConversionResult, name: string): number {
  let count = 0;
  for (const paletteIndex of result.decoded.primary) {
    if (paletteIndex < 0) continue;
    if (result.decoded.palette[paletteIndex]?.name === name) count += 1;
  }
  return count;
}

function occupiedCoordinates(result: EngineConversionResult): number[] {
  const coordinates: number[] = [];
  result.decoded.primary.forEach((paletteIndex, index) => {
    if (paletteIndex >= 0) coordinates.push(index);
  });
  return coordinates;
}

function expectCode(operation: () => unknown, code: string): void {
  try {
    operation();
    throw new Error(`Expected ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(M2SError);
    expect((error as M2SError).code).toBe(code);
  }
}

describe('golden pine regression', () => {
  it('matches every geometric and binary acceptance count through independent decoding', async () => {
    const result = convert();
    expect(result.report.dimensions).toEqual([7, 11, 7]);
    expect(result.report.sourceOrigin).toEqual([0, 0, 0]);
    expect(result.report.sourceOffset).toEqual([3, 0, 3]);
    expect(result.report.transformedAnchor).toEqual([3, 0, 3]);
    expect(result.report.groundLevel).toBe(0);
    expect(result.report.overlaps).toBe(5);
    expect(result.report.lostClaims).toBe(5);
    expect(result.report.tiedConflictCount).toBe(0);
    expect(result.report.voxelVisits).toBe(176);
    expect(result.report.occupied).toBe(171);
    expect(result.report.empty).toBe(368);
    expect(result.report.explicitAir).toBe(0);
    expect(result.report.written).toBe(171);
    expect(result.report.paletteComplexity).toBe(2);
    expect(result.report.roleDistribution).toMatchObject({ trunk: 9, canopy: 162 });
    expect(result.report.components).toHaveLength(1);
    expect(result.report.floatingComponents).toBe(0);

    expect(result.decoded.primary).toHaveLength(539);
    expect(result.decoded.secondary).toHaveLength(539);
    expect([...result.decoded.secondary].every((index) => index === -1)).toBe(true);
    expect([...result.decoded.primary].filter((index) => index === -1)).toHaveLength(368);
    expect(occupiedCoordinates(result)).toHaveLength(171);
    expect(blockCount(result, 'minecraft:oak_log')).toBe(9);
    expect(blockCount(result, 'minecraft:oak_leaves')).toBe(162);
    const trunkBase = indexForPosition(result.decoded.size, 3, 0, 3);
    const trunkPaletteIndex = result.decoded.primary[trunkBase];
    expect(trunkPaletteIndex).toBeGreaterThanOrEqual(0);
    expect(result.decoded.palette[trunkPaletteIndex ?? -1]?.name).toBe('minecraft:oak_log');
    expect(result.decoded.worldOrigin).toEqual([0, 0, 0]);

    const independentlyDecoded = decodeStructure(result.bytes);
    expect(independentlyDecoded.primary).toEqual(result.decoded.primary);
    expect(independentlyDecoded.secondary).toEqual(result.decoded.secondary);
    const prismarine = await nbt.parse(Buffer.from(result.bytes), 'little');
    expect(prismarine.type).toBe('little');
    expect(prismarine.metadata.size).toBe(result.bytes.length);
    expect(prismarine.parsed.value).toMatchObject({ format_version: { type: 'int', value: 1 } });
    expect(convert().bytes).toEqual(result.bytes);
  });

  it('is invariant to reversed element, group, and outliner ordering', () => {
    const baseline = convert();
    const input = asRecord(readPineInput(), 'TEST_INPUT', 'Expected pine object');
    asArray(input.elements, 'TEST_INPUT', 'Expected elements').reverse();
    asArray(input.groups, 'TEST_INPUT', 'Expected groups').reverse();
    const outliner = asArray(input.outliner, 'TEST_INPUT', 'Expected outliner');
    outliner.reverse();
    for (const entry of outliner) {
      const group = asRecord(entry, 'TEST_INPUT', 'Expected outliner group');
      asArray(group.children, 'TEST_INPUT', 'Expected children').reverse();
    }
    expect(convert(input).bytes).toEqual(baseline.bytes);
  });

  it('preserves occupied coordinates exactly across palette swaps', () => {
    const oak = convert();
    const spruce = convert(readPineInput(), spruceMaterialResolver);
    expect(occupiedCoordinates(spruce)).toEqual(occupiedCoordinates(oak));
    expect(spruce.report.dimensions).toEqual(oak.report.dimensions);
    expect(spruce.bytes).not.toEqual(oak.bytes);
    expect(blockCount(spruce, 'minecraft:spruce_log')).toBe(9);
    expect(blockCount(spruce, 'minecraft:spruce_leaves')).toBe(162);
  });

  it('honors nearest nested inheritance and explicit element overrides', () => {
    const baseline = convert();
    const nested = asRecord(readPineInput(), 'TEST_INPUT', 'Expected pine object');
    const groups = asArray(nested.groups, 'TEST_INPUT', 'Expected groups');
    const outliner = asArray(nested.outliner, 'TEST_INPUT', 'Expected outliner');
    groups.push({
      uuid: '33333333-3333-4333-8333-333333333333',
      name: 'pine',
      m2s: { material: 'canopy', priority: -10 },
    });
    nested.outliner = [{
      uuid: '33333333-3333-4333-8333-333333333333',
      children: outliner,
    }];
    expect(convert(nested).bytes).toEqual(baseline.bytes);

    const overridden = asRecord(readPineInput(), 'TEST_INPUT', 'Expected pine object');
    const elements = asArray(overridden.elements, 'TEST_INPUT', 'Expected elements');
    const trunk = elements.map((entry) => asRecord(entry, 'TEST_INPUT', 'Expected element')).find((entry) => entry.uuid === TRUNK_UUID);
    expect(trunk).toBeDefined();
    if (trunk === undefined) throw new Error('Missing trunk');
    trunk.m2s = { material: 'canopy', priority: 100 };
    const overriddenResult = convert(overridden);
    expect(occupiedCoordinates(overriddenResult)).toEqual(occupiedCoordinates(baseline));
    expect(blockCount(overriddenResult, 'minecraft:oak_log')).toBe(0);
    expect(blockCount(overriddenResult, 'minecraft:oak_leaves')).toBe(171);
  });

  it('rejects unsupported rotated geometry instead of substituting a bounding box', () => {
    const input = asRecord(readPineInput(), 'TEST_INPUT', 'Expected pine object');
    const elements = asArray(input.elements, 'TEST_INPUT', 'Expected elements');
    const first = asRecord(elements[0], 'TEST_INPUT', 'Expected element');
    first.rotation = [0, 45, 0];
    expectCode(() => convert(input), 'GEOMETRY_ROTATION_UNSUPPORTED');
  });
});
