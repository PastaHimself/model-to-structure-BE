import { describe, expect, it } from 'vitest';
import { convertBbmodelJson, convertNormalizedModel } from '../../src/core/engine.js';
import { encodeStructure } from '../../src/core/structure/index.js';
import * as publicApi from '../../src/index.js';
import { makeElement, makeModel, testMaterialResolver } from '../helpers/voxel-fixtures.js';
import { readPineInput, pineMaterialResolver } from '../helpers/pine-fixtures.js';
import { readFileSync } from 'node:fs';

describe('reusable conversion engine', () => {
  it('exports a filesystem-independent public API and converts normalized models', () => {
    expect(typeof publicApi.convertBbmodel).toBe('function');
    expect(typeof publicApi.convertNormalizedModel).toBe('function');
    expect(typeof publicApi.decodeStructure).toBe('function');
    const model = makeModel([makeElement('one', [0, 0, 0], [1, 1, 1])]);
    const result = convertNormalizedModel(model, { unitsPerBlock: 1 }, testMaterialResolver);
    expect(result.report.occupied).toBe(1);
    expect(result.decoded.size).toEqual([1, 1, 1]);
    expect(encodeStructure(result.decoded)).toEqual(result.bytes);
  });

  it('converts JSON text without filesystem access and repeats byte-identically', () => {
    const text = readFileSync(new URL('../../examples/models/pine_01.bbmodel', import.meta.url), 'utf8');
    const first = convertBbmodelJson(text, { unitsPerBlock: 1 }, pineMaterialResolver);
    const second = convertBbmodelJson(text, { unitsPerBlock: 1 }, pineMaterialResolver);
    expect(first.bytes).toEqual(second.bytes);
    expect(first.report.dimensions).toEqual([7, 11, 7]);
    expect(readPineInput()).toBeTypeOf('object');
  });
});
