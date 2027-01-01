import { describe, expect, it } from 'vitest';
import type { NormalizedElement, NormalizedModel } from '../../src/core/model.js';
import { decodeStructure, encodeStructure } from '../../src/core/structure/index.js';
import type { Vec3 } from '../../src/core/types.js';
import { voxelize, type VoxelizationResult } from '../../src/core/voxelization.js';
import { makeElement, makeModel, testMaterialResolver } from '../helpers/voxel-fixtures.js';

function convertModel(model: NormalizedModel, origin: Vec3 = [0, 0, 0]): VoxelizationResult {
  return voxelize(model, { unitsPerBlock: 1, origin }, testMaterialResolver);
}

function translateModel(model: NormalizedModel, offset: Vec3): NormalizedModel {
  const move = (value: Vec3): Vec3 => [value[0] + offset[0], value[1] + offset[1], value[2] + offset[2]];
  return {
    ...model,
    elements: model.elements.map((element) => ({
      ...element,
      bounds: { min: move(element.bounds.min), max: move(element.bounds.max) },
      origin: move(element.origin),
    })),
  };
}

function rotateModel(model: NormalizedModel): NormalizedModel {
  const rotate = (value: Vec3): Vec3 => [value[2], value[1], -value[0]];
  const elements = model.elements.map((element): NormalizedElement => {
    const first = rotate(element.bounds.min);
    const second = rotate(element.bounds.max);
    return {
      ...element,
      bounds: {
        min: [Math.min(first[0], second[0]), Math.min(first[1], second[1]), Math.min(first[2], second[2])],
        max: [Math.max(first[0], second[0]), Math.max(first[1], second[1]), Math.max(first[2], second[2])],
      },
      origin: rotate(element.origin),
    };
  });
  return { ...model, elements };
}

describe('geometry properties', () => {
  const elements = [
    makeElement('trunk', [0, 0, 0], [1, 4, 1], 10, 'trunk'),
    makeElement('canopy', [-2, 2, -1], [3, 4, 2], 0, 'leaves'),
    makeElement('rock', [3, 0, 2], [4, 1, 3], 0, 'stone'),
  ];

  it('preserves mathematical volume and binary round trips', () => {
    const result = convertModel(makeModel(elements));
    const volumes = elements.map((element) => (
      (element.bounds.max[0] - element.bounds.min[0])
      * (element.bounds.max[1] - element.bounds.min[1])
      * (element.bounds.max[2] - element.bounds.min[2])
    ));
    expect(volumes.reduce((sum, value) => sum + value, 0)).toBe(35);
    expect(result.report.voxelVisits).toBe(35);
    expect(decodeStructure(encodeStructure(result.structure))).toMatchObject({ size: result.structure.size });
  });

  it('is translation-invariant when the anchor is translated too', () => {
    const model = makeModel(elements);
    const offset: Vec3 = [7, -3, 11];
    const original = convertModel(model);
    const translated = convertModel(translateModel(model, offset), offset);
    expect(encodeStructure(translated.structure)).toEqual(encodeStructure(original.structure));
  });

  it('is invariant to element ordering and restores geometry after four rotations', () => {
    const model = makeModel(elements);
    const original = convertModel(model);
    const reversed = convertModel(makeModel([...elements].reverse()));
    expect(encodeStructure(reversed.structure)).toEqual(encodeStructure(original.structure));

    let rotated = model;
    for (let index = 0; index < 4; index += 1) rotated = rotateModel(rotated);
    expect(rotated.elements.map((element) => element.bounds)).toEqual(model.elements.map((element) => element.bounds));
    expect(encodeStructure(convertModel(rotated).structure)).toEqual(encodeStructure(original.structure));
  });

  it('keeps every palette reference within bounds after round-trip decoding', () => {
    const result = convertModel(makeModel(elements));
    const decoded = decodeStructure(encodeStructure(result.structure));
    for (const layer of [decoded.primary, decoded.secondary]) {
      for (const index of layer) expect(index >= -1 && index < decoded.palette.length).toBe(true);
    }
  });
});
