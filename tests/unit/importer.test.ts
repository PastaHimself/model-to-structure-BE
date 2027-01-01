import { describe, expect, it } from 'vitest';
import { M2SError } from '../../src/core/diagnostics.js';
import { importBbmodel, parseBbmodel } from '../../src/core/importer/index.js';
import { LIMITS } from '../../src/core/limits.js';

type TestRecord = Record<string, unknown>;

interface TestModel {
  meta: TestRecord;
  name: string;
  elements: TestRecord[];
  groups: TestRecord[];
  outliner: unknown[];
  textures: TestRecord[];
  cubes?: TestRecord[];
}

function validModel(): TestModel {
  return {
    meta: { format_version: '5.0', model_format: 'free', box_uv: true },
    name: 'Test tree',
    textures: [
      { uuid: 'texture-trunk', name: 'trunk.png', uv_width: 16, uv_height: 16 },
      { uuid: 'texture-canopy', name: 'canopy.png', relative_path: 'textures/canopy.png' },
    ],
    groups: [
      { uuid: 'group-root', name: 'tree', origin: [0, 0, 0], rotation: [0, 0, 0], m2s: { material: 'wood', priority: 5 } },
      { uuid: 'group-trunk', name: 'trunk', m2s: { material: 'trunk', priority: 100 } },
      { uuid: 'group-canopy', name: 'canopy', m2s: { material: 'leaves', priority: 0 } },
    ],
    elements: [
      {
        uuid: 'cube-trunk',
        name: 'trunk main',
        type: 'cube',
        from: [0, 0, 0],
        to: [1, 9, 1],
        origin: [0, 0, 0],
        faces: { north: { texture: 'texture-trunk' }, up: { texture: 'texture-trunk' } },
        m2s: { priority: 100 },
      },
      {
        uuid: 'cube-canopy',
        name: 'canopy main',
        from: [-3, 4, -3],
        to: [4, 6, 4],
        origin: [1, 2, 3],
        visibility: false,
        faces: { north: { texture: 'texture-canopy' } },
      },
    ],
    outliner: [
      {
        uuid: 'group-root',
        isOpen: true,
        children: [
          { uuid: 'group-trunk', children: ['cube-trunk'] },
          { uuid: 'group-canopy', children: ['cube-canopy'] },
        ],
      },
    ],
  };
}

function element(model: TestModel, index: number): TestRecord {
  const value = model.elements[index];
  if (value === undefined) throw new Error('Missing test element');
  return value;
}

function group(model: TestModel, index: number): TestRecord {
  const value = model.groups[index];
  if (value === undefined) throw new Error('Missing test group');
  return value;
}

function capture(model: unknown): M2SError {
  try {
    importBbmodel(model);
  } catch (error) {
    if (error instanceof M2SError) return error;
    throw error;
  }
  throw new Error('Expected import to fail');
}

function expectCode(model: unknown, code: string): M2SError {
  const error = capture(model);
  expect(error.code).toBe(code);
  return error;
}

function captureParse(text: string): M2SError {
  try {
    parseBbmodel(text);
  } catch (error) {
    if (error instanceof M2SError) return error;
    throw error;
  }
  throw new Error('Expected parsing to fail');
}

describe('Blockbench 5 Generic Model importer', () => {
  it('normalizes cubes, nested UUID groups, pivots, textures, and metadata', () => {
    const result = importBbmodel(validModel());
    expect(result.model.formatVersion).toBe('5.0');
    expect(result.model.modelFormat).toBe('free');
    expect(result.model.name).toBe('Test tree');
    expect(result.model.metadata).toMatchObject({ format_version: '5.0', model_format: 'free' });
    expect(result.model.elements).toHaveLength(2);
    expect(result.model.groups).toHaveLength(3);
    expect(result.model.textures).toHaveLength(2);

    const trunk = result.model.elements[0];
    const canopy = result.model.elements[1];
    expect(trunk).toMatchObject({
      uuid: 'cube-trunk',
      name: 'trunk main',
      groupPath: ['tree', 'trunk'],
      groupUuids: ['group-root', 'group-trunk'],
      bounds: { min: [0, 0, 0], max: [1, 9, 1] },
      origin: [0, 0, 0],
      rotation: [0, 0, 0],
      stretch: [1, 1, 1],
      inflate: 0,
      priority: 100,
      export: true,
      textureUuids: ['texture-trunk'],
    });
    expect(canopy).toMatchObject({
      uuid: 'cube-canopy',
      groupPath: ['tree', 'canopy'],
      bounds: { min: [-3, 4, -3], max: [4, 6, 4] },
      origin: [1, 2, 3],
      priority: 0,
      export: true,
      visible: false,
      textureUuids: ['texture-canopy'],
    });
    expect(result.model.groups[1]).toMatchObject({ material: 'trunk', priority: 100 });
    expect(result.diagnostics.some((item) => item.code === 'ELEMENT_HIDDEN_BUT_EXPORTED')).toBe(true);
  });

  it('normalizes reversed, negative, and fractional bounds without changing volume', () => {
    const model = validModel();
    element(model, 0).from = [1.5, -2, 3];
    element(model, 0).to = [-0.5, 4.25, -1];
    const result = importBbmodel(model);
    expect(result.model.elements[0]?.bounds).toEqual({ min: [-0.5, -2, -1], max: [1.5, 4.25, 3] });
  });

  it('supports the cubes alias and numeric texture indices', () => {
    const model = validModel();
    const alias: TestRecord = { ...model, cubes: model.elements };
    delete alias.elements;
    element(model, 1).faces = { north: { texture: 1 } };
    const result = importBbmodel(alias);
    expect(result.model.elements).toHaveLength(2);
    expect(result.model.elements[1]?.textureUuids).toEqual(['texture-canopy']);
  });

  it('distinguishes export exclusion from viewport visibility and inherits group export', () => {
    const model = validModel();
    group(model, 1).export = false;
    const result = importBbmodel(model);
    expect(result.model.elements[0]?.export).toBe(false);
    expect(result.model.elements[1]?.export).toBe(true);
    expect(result.model.elements[1]?.visible).toBe(false);
    expect(result.diagnostics.some((item) => item.code === 'ELEMENT_EXPORT_EXCLUDED')).toBe(true);
  });

  it('retains valid unreferenced elements at root with actionable diagnostics', () => {
    const model = validModel();
    model.outliner = [];
    const result = importBbmodel(model);
    expect(result.model.elements).toHaveLength(2);
    expect(result.model.elements.every((item) => item.groupPath.length === 0)).toBe(true);
    expect(result.diagnostics.some((item) => item.code === 'OUTLINER_UNREFERENCED_ELEMENT')).toBe(true);
  });

  it('rejects missing, duplicate, and cyclic UUID references with context', () => {
    const missing = validModel();
    missing.outliner = ['missing-uuid'];
    expectCode(missing, 'OUTLINER_UUID_MISSING');

    const duplicate = validModel();
    element(duplicate, 1).uuid = 'cube-trunk';
    const duplicateError = expectCode(duplicate, 'DUPLICATE_UUID');
    expect(duplicateError.context.elementUuid).toBe('cube-trunk');

    const missingElementUuid = validModel();
    delete element(missingElementUuid, 0).uuid;
    expectCode(missingElementUuid, 'UUID_MISSING');

    const cyclic = validModel();
    cyclic.outliner = [
      { uuid: 'group-root', children: [{ uuid: 'group-trunk', children: ['group-root'] }] },
    ];
    expectCode(cyclic, 'OUTLINER_CYCLE');
  });

  it('enforces element and nesting limits before traversing unbounded input', () => {
    const excessive = validModel();
    excessive.elements = Array.from({ length: LIMITS.maxElements + 1 }, () => ({}));
    expectCode(excessive, 'LIMIT_ELEMENTS');

    const deep = validModel();
    const groups: TestRecord[] = [];
    let children: unknown[] = ['cube-trunk'];
    for (let index = 0; index < LIMITS.maxNestingDepth + 2; index += 1) {
      groups.push({ uuid: `group-${index}`, name: `group-${index}` });
      children = [{ uuid: `group-${index}`, children }];
    }
    deep.groups = groups;
    deep.outliner = children;
    deep.elements = [{ uuid: 'cube-trunk', from: [0, 0, 0], to: [1, 1, 1] }];
    deep.textures = [];
    expectCode(deep, 'LIMIT_OUTLINER_DEPTH');
  });

  it('rejects invalid coordinates and reports element UUID and group path', () => {
    const model = validModel();
    element(model, 1).from = [Number.NaN, 4, -3];
    const error = expectCode(model, 'COORDINATE_INVALID');
    expect(error.context.elementUuid).toBe('cube-canopy');
    expect(error.context.groupPath).toEqual(['tree', 'canopy']);

    const infinite = validModel();
    element(infinite, 0).to = [1, Number.POSITIVE_INFINITY, 1];
    expectCode(infinite, 'COORDINATE_INVALID');

    const wrongLength = validModel();
    element(wrongLength, 0).from = [0, 0];
    expectCode(wrongLength, 'COORDINATE_INVALID');
  });

  it('rejects zero-volume and unsupported element geometry', () => {
    const zero = validModel();
    element(zero, 0).to = [1, 0, 1];
    expectCode(zero, 'GEOMETRY_ZERO_VOLUME');

    const mesh = validModel();
    element(mesh, 0).type = 'mesh';
    expectCode(mesh, 'ELEMENT_TYPE_UNSUPPORTED');

    const rotated = validModel();
    element(rotated, 0).rotation = [0, 45, 0];
    expectCode(rotated, 'GEOMETRY_ROTATION_UNSUPPORTED');

    const groupRotated = validModel();
    group(groupRotated, 1).rotation = [0, 0, 90];
    expectCode(groupRotated, 'GROUP_ROTATION_UNSUPPORTED');

    const inflated = validModel();
    element(inflated, 0).inflate = 0.1;
    expectCode(inflated, 'GEOMETRY_INFLATE_UNSUPPORTED');

    const stretched = validModel();
    element(stretched, 0).stretch = [2, 1, 1];
    expectCode(stretched, 'GEOMETRY_TRANSFORM_UNSUPPORTED');
  });

  it('rejects empty models, unsupported versions/formats, and invalid materials', () => {
    const empty = validModel();
    empty.elements = [];
    empty.groups = [];
    empty.outliner = [];
    expectCode(empty, 'MODEL_EMPTY');

    const excluded = validModel();
    for (const item of excluded.elements) item.export = false;
    expectCode(excluded, 'MODEL_EMPTY');

    const version = validModel();
    version.meta.format_version = '4.9';
    expectCode(version, 'BBMODEL_VERSION_UNSUPPORTED');

    const format = validModel();
    format.meta.model_format = 'bedrock';
    expectCode(format, 'BBMODEL_FORMAT_UNSUPPORTED');

    const material = validModel();
    element(material, 0).m2s = { material: '' };
    expectCode(material, 'MATERIAL_INVALID');

    const ambiguous = validModel();
    element(ambiguous, 0).faces = {
      north: { material_name: 'oak' },
      south: { material_name: 'stone' },
    };
    expectCode(ambiguous, 'MATERIAL_AMBIGUOUS');
  });

  it('validates texture references and duplicate texture UUIDs', () => {
    const missing = validModel();
    element(missing, 0).faces = { north: { texture: 'not-present' } };
    expectCode(missing, 'TEXTURE_REFERENCE_MISSING');

    const duplicate = validModel();
    duplicate.textures[1] = { uuid: 'texture-trunk', name: 'duplicate.png' };
    expectCode(duplicate, 'DUPLICATE_UUID');
  });

  it('rejects malformed JSON and oversized input with stable codes', () => {
    expect(captureParse('{').code).toBe('INVALID_JSON');
    expect(captureParse(' '.repeat(LIMITS.maxInputBytes + 1)).code).toBe('LIMIT_INPUT_BYTES');
    expectCode(null, 'BBMODEL_ROOT_INVALID');
  });
});
