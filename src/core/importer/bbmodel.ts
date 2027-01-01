import { diagnostic, M2SError, type Diagnostic, type DiagnosticContext } from '../diagnostics.js';
import { LIMITS } from '../limits.js';
import type {
  ImportResult,
  NormalizedElement,
  NormalizedGroup,
  NormalizedModel,
  TextureReference,
} from '../model.js';
import { compareStrings } from '../types.js';
import {
  asArray,
  asRecord,
  materialName,
  nodeName,
  optionalBoolean,
  optionalFiniteNumber,
  optionalString,
  parseM2S,
  requiredUuid,
  vector,
  type UnknownRecord,
} from './validation.js';

interface GroupContext extends NormalizedGroup {
  readonly depth: number;
}

interface ElementPlacement {
  readonly parents: readonly GroupContext[];
  readonly jsonPath: string;
}

function readRecords(
  value: unknown,
  code: string,
  label: string,
  limit: number,
  limitCode: string,
): UnknownRecord[] {
  const array = asArray(value, code, `${label} must be an array`);
  if (array.length > limit) throw new M2SError(limitCode, `${label} exceeds the configured count limit`);
  return array.map((item, index) => asRecord(item, code, `${label}[${index}] must be an object`, { jsonPath: `${label}[${index}]` }));
}

function indexNodes(
  records: readonly UnknownRecord[],
  label: string,
  destination: Map<string, UnknownRecord>,
  uuids: Set<string>,
): void {
  records.forEach((record, index) => {
    const jsonPath = `${label}[${index}]`;
    const uuid = requiredUuid(record, { jsonPath });
    if (uuids.has(uuid)) {
      throw new M2SError('DUPLICATE_UUID', `Duplicate UUID ${uuid}`, {
        ...(label === 'elements' ? { elementUuid: uuid } : {}),
        jsonPath,
        details: { nodeType: label },
      });
    }
    uuids.add(uuid);
    destination.set(uuid, record);
  });
}

function optionalPositiveNumber(record: UnknownRecord, key: string, context: DiagnosticContext): number | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new M2SError('TEXTURE_INVALID', `${key} must be a positive finite number`, context);
  }
  return value;
}

function parseTextures(records: readonly UnknownRecord[], uuids: Set<string>): {
  readonly normalized: readonly TextureReference[];
  readonly uuids: ReadonlySet<string>;
} {
  const normalized: TextureReference[] = [];
  const textureUuids = new Set<string>();
  records.forEach((record, index) => {
    const jsonPath = `textures[${index}]`;
    const uuid = requiredUuid(record, { jsonPath });
    if (uuids.has(uuid)) throw new M2SError('DUPLICATE_UUID', `Duplicate UUID ${uuid}`, { jsonPath });
    uuids.add(uuid);
    textureUuids.add(uuid);
    const context = { jsonPath };
    const name = nodeName(record, uuid, context);
    const path = optionalString(record, 'path', 'TEXTURE_INVALID', context);
    const relativePath = optionalString(record, 'relative_path', 'TEXTURE_INVALID', context);
    const source = optionalString(record, 'source', 'TEXTURE_INVALID', context);
    const width = optionalPositiveNumber(record, 'uv_width', context);
    const height = optionalPositiveNumber(record, 'uv_height', context);
    normalized.push({
      uuid,
      name,
      ...(path === undefined ? {} : { path }),
      ...(relativePath === undefined ? {} : { relativePath }),
      ...(source === undefined ? {} : { source }),
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
    });
  });
  return { normalized, uuids: textureUuids };
}

function elementContext(uuid: string, parents: readonly GroupContext[], jsonPath: string): DiagnosticContext {
  return { elementUuid: uuid, groupPath: parents.map((parent) => parent.name), jsonPath };
}

function parseGroup(
  uuid: string,
  record: UnknownRecord,
  parents: readonly GroupContext[],
  jsonPath: string,
): GroupContext {
  const name = nodeName(record, uuid, { jsonPath });
  const groupPath = [...parents.map((parent) => parent.name), name];
  const context: DiagnosticContext = { groupPath, jsonPath, details: { nodeUuid: uuid, nodeType: 'group' } };
  const origin = vector(record.origin, [0, 0, 0], 'GROUP_ORIGIN_INVALID', context);
  const rotation = vector(record.rotation, [0, 0, 0], 'GROUP_TRANSFORM_INVALID', context);
  if (rotation.some((value) => value !== 0)) {
    throw new M2SError('GROUP_ROTATION_UNSUPPORTED', `Group ${uuid} has a nested rotation transform`, context);
  }
  const exportFlag = optionalBoolean(record, 'export', true, 'EXPORT_FLAG_INVALID', context);
  const visible = optionalBoolean(record, 'visibility', true, 'VISIBILITY_FLAG_INVALID', context);
  const metadata = parseM2S(record, context);
  const parent = parents[parents.length - 1];
  return {
    uuid,
    name,
    ...(parent === undefined ? {} : { parentUuid: parent.uuid }),
    groupPath,
    origin,
    rotation,
    ...metadata,
    export: exportFlag,
    visible,
    depth: parents.length + 1,
  };
}

function parseElement(
  record: UnknownRecord,
  index: number,
  placement: ElementPlacement,
  textures: readonly TextureReference[],
  textureUuids: ReadonlySet<string>,
  diagnostics: Diagnostic[],
): NormalizedElement {
  const parents = placement.parents;
  const uuid = requiredUuid(record, { jsonPath: placement.jsonPath });
  const context = elementContext(uuid, parents, placement.jsonPath);
  const name = nodeName(record, uuid, context);
  if (record.type !== undefined && record.type !== 'cube') {
    const type = typeof record.type === 'string' ? record.type : typeof record.type;
    throw new M2SError('ELEMENT_TYPE_UNSUPPORTED', `Element ${uuid} has unsupported type ${type}`, context);
  }
  if (record.from === undefined || record.to === undefined) {
    throw new M2SError('COORDINATE_INVALID', `Element ${uuid} requires from and to coordinates`, context);
  }
  const from = vector(record.from, [0, 0, 0], 'COORDINATE_INVALID', context);
  const to = vector(record.to, [0, 0, 0], 'COORDINATE_INVALID', context);
  const min: [number, number, number] = [
    Math.min(from[0], to[0]),
    Math.min(from[1], to[1]),
    Math.min(from[2], to[2]),
  ];
  const max: [number, number, number] = [
    Math.max(from[0], to[0]),
    Math.max(from[1], to[1]),
    Math.max(from[2], to[2]),
  ];
  if (min[0] === max[0] || min[1] === max[1] || min[2] === max[2]) {
    throw new M2SError('GEOMETRY_ZERO_VOLUME', `Element ${uuid} has zero volume`, context);
  }
  const origin = vector(record.origin, [0, 0, 0], 'PIVOT_INVALID', context);
  const rotation = vector(record.rotation, [0, 0, 0], 'GEOMETRY_TRANSFORM_INVALID', context);
  if (rotation.some((value) => value !== 0)) {
    throw new M2SError('GEOMETRY_ROTATION_UNSUPPORTED', `Element ${uuid} has unsupported rotation`, context);
  }
  const stretch = vector(record.stretch, [1, 1, 1], 'GEOMETRY_TRANSFORM_INVALID', context);
  if (stretch.some((value) => value !== 1)) {
    throw new M2SError('GEOMETRY_TRANSFORM_UNSUPPORTED', `Element ${uuid} has unsupported stretch`, context);
  }
  const inflate = optionalFiniteNumber(record, 'inflate', 0, 'GEOMETRY_TRANSFORM_INVALID', context);
  if (inflate !== 0) {
    throw new M2SError('GEOMETRY_INFLATE_UNSUPPORTED', `Element ${uuid} has unsupported inflation`, context);
  }
  const ownExport = optionalBoolean(record, 'export', true, 'EXPORT_FLAG_INVALID', context);
  const ownVisible = optionalBoolean(record, 'visibility', true, 'VISIBILITY_FLAG_INVALID', context);
  const metadata = parseM2S(record, context);
  const referencedTextures = new Set<string>();
  const faceMaterials = new Set<string>();
  if (record.faces !== undefined) {
    const faces = asRecord(record.faces, 'FACES_INVALID', `Element ${uuid} faces must be an object`, context);
    for (const [faceName, faceValue] of Object.entries(faces).sort(([left], [right]) => compareStrings(left, right))) {
      const faceContext = { ...context, jsonPath: `${placement.jsonPath}.faces.${faceName}` };
      const face = asRecord(faceValue, 'FACES_INVALID', `Face ${faceName} must be an object`, faceContext);
      const texture = face.texture;
      if (texture !== undefined && texture !== null) {
        if (typeof texture === 'string') {
          if (!textureUuids.has(texture)) {
            throw new M2SError('TEXTURE_REFERENCE_MISSING', `Element ${uuid} references missing texture ${texture}`, faceContext);
          }
          referencedTextures.add(texture);
        } else if (typeof texture === 'number' && Number.isInteger(texture)) {
          const reference = textures[texture];
          if (reference === undefined) {
            throw new M2SError('TEXTURE_REFERENCE_MISSING', `Element ${uuid} references missing texture index ${String(texture)}`, faceContext);
          }
          referencedTextures.add(reference.uuid);
        } else {
          throw new M2SError('TEXTURE_REFERENCE_INVALID', `Element ${uuid} has an invalid texture reference`, faceContext);
        }
      }
      if (face.material_name !== undefined) faceMaterials.add(materialName(face.material_name, faceContext));
    }
  }
  if (faceMaterials.size > 1) {
    throw new M2SError('MATERIAL_AMBIGUOUS', `Element ${uuid} has conflicting face materials`, context);
  }
  const faceMaterial = [...faceMaterials][0];
  const material = metadata.material ?? faceMaterial;
  const exportFlag = ownExport && parents.every((parent) => parent.export);
  const visible = ownVisible && parents.every((parent) => parent.visible);
  let priority = metadata.priority;
  if (priority === undefined) {
    for (let parentIndex = parents.length - 1; parentIndex >= 0; parentIndex -= 1) {
      const candidate = parents[parentIndex]?.priority;
      if (candidate !== undefined) {
        priority = candidate;
        break;
      }
    }
  }
  const textureList = [...referencedTextures].sort(compareStrings);
  if (!exportFlag) {
    diagnostics.push(diagnostic('info', 'ELEMENT_EXPORT_EXCLUDED', `Element ${uuid} is excluded by its export flag or parent group`, context));
  } else if (!visible) {
    diagnostics.push(diagnostic('warning', 'ELEMENT_HIDDEN_BUT_EXPORTED', `Element ${uuid} is hidden in the viewport but remains exported`, context));
  }
  return {
    uuid,
    name,
    groupPath: parents.map((parent) => parent.name),
    groupUuids: parents.map((parent) => parent.uuid),
    bounds: { min, max },
    origin,
    rotation,
    stretch,
    inflate,
    ...(material === undefined ? {} : { material }),
    priority: priority ?? 0,
    carve: metadata.carve || parents.some((parent) => parent.carve),
    export: exportFlag,
    visible,
    textureUuids: textureList,
    source: { index, ownExport, ownVisible },
  };
}

export function parseBbmodel(text: string): unknown {
  if (new TextEncoder().encode(text).length > LIMITS.maxInputBytes) {
    throw new M2SError('LIMIT_INPUT_BYTES', 'bbmodel input exceeds the configured byte limit');
  }
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch (error) {
    throw new M2SError('INVALID_JSON', 'Invalid bbmodel JSON', {}, { cause: error });
  }
}

export function importBbmodel(input: unknown): ImportResult {
  const root = asRecord(input, 'BBMODEL_ROOT_INVALID', 'bbmodel root must be an object');
  const meta = asRecord(root.meta, 'BBMODEL_META_INVALID', 'bbmodel meta must be an object', { jsonPath: 'meta' });
  if (meta.format_version !== '5.0') {
    throw new M2SError('BBMODEL_VERSION_UNSUPPORTED', `Unsupported bbmodel format_version ${String(meta.format_version)}`, { jsonPath: 'meta.format_version' });
  }
  if (meta.model_format !== 'free') {
    throw new M2SError('BBMODEL_FORMAT_UNSUPPORTED', `Unsupported Blockbench model format ${String(meta.model_format)}`, { jsonPath: 'meta.model_format' });
  }
  const elementValue = root.elements === undefined ? root.cubes : root.elements;
  const elementRecords = readRecords(elementValue, 'BBMODEL_ELEMENTS_INVALID', 'elements', LIMITS.maxElements, 'LIMIT_ELEMENTS');
  if (elementRecords.length === 0) throw new M2SError('MODEL_EMPTY', 'bbmodel contains no elements');
  const groupRecords = readRecords(root.groups ?? [], 'BBMODEL_GROUPS_INVALID', 'groups', LIMITS.maxGroups, 'LIMIT_GROUPS');
  const textureRecords = readRecords(root.textures ?? [], 'BBMODEL_TEXTURES_INVALID', 'textures', LIMITS.maxTextures, 'LIMIT_TEXTURES');
  const outliner = root.outliner === undefined ? [] : asArray(root.outliner, 'OUTLINER_INVALID', 'outliner must be an array');

  const uuids = new Set<string>();
  const elementByUuid = new Map<string, UnknownRecord>();
  const groupByUuid = new Map<string, UnknownRecord>();
  indexNodes(elementRecords, 'elements', elementByUuid, uuids);
  indexNodes(groupRecords, 'groups', groupByUuid, uuids);
  const textures = parseTextures(textureRecords, uuids);

  const diagnostics: Diagnostic[] = [];
  const visited = new Set<string>();
  const groupInfos = new Map<string, GroupContext>();
  const elementPlacements = new Map<string, ElementPlacement>();

  function visitEntry(
    entry: unknown,
    parents: readonly GroupContext[],
    ancestors: ReadonlySet<string>,
    jsonPath: string,
  ): void {
    if (typeof entry === 'string') {
      visitNode(entry, [], parents, ancestors, jsonPath, false);
      return;
    }
    const record = asRecord(entry, 'OUTLINER_INVALID', 'Outliner entries must be UUID strings or objects', { jsonPath });
    const uuid = requiredUuid(record, { jsonPath });
    const children = record.children === undefined
      ? []
      : asArray(record.children, 'OUTLINER_INVALID', `Outliner ${uuid} children must be an array`, { jsonPath });
    visitNode(uuid, children, parents, ancestors, jsonPath, true);
  }

  function visitNode(
    uuid: string,
    children: readonly unknown[],
    parents: readonly GroupContext[],
    ancestors: ReadonlySet<string>,
    jsonPath: string,
    objectEntry: boolean,
  ): void {
    const group = groupByUuid.get(uuid);
    const element = elementByUuid.get(uuid);
    if (group === undefined && element === undefined) {
      throw new M2SError('OUTLINER_UUID_MISSING', `Outliner references missing UUID ${uuid}`, { jsonPath, details: { nodeUuid: uuid } });
    }
    if (ancestors.has(uuid)) {
      throw new M2SError('OUTLINER_CYCLE', `Outliner cycle detected at ${uuid}`, {
        groupPath: parents.map((parent) => parent.name),
        jsonPath,
        details: { nodeUuid: uuid },
      });
    }
    if (visited.has(uuid)) {
      throw new M2SError('OUTLINER_DUPLICATE_REFERENCE', `Outliner UUID ${uuid} is referenced more than once`, { jsonPath });
    }
    if (objectEntry && group === undefined) {
      throw new M2SError('OUTLINER_GROUP_INVALID', `Outliner element ${uuid} cannot have children`, { jsonPath });
    }
    visited.add(uuid);
    if (group !== undefined) {
      if (parents.length >= LIMITS.maxNestingDepth) {
        throw new M2SError('LIMIT_OUTLINER_DEPTH', 'Outliner nesting exceeds the configured depth limit', { jsonPath });
      }
      const info = parseGroup(uuid, group, parents, jsonPath);
      groupInfos.set(uuid, info);
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(uuid);
      children.forEach((child, index) => {
        visitEntry(child, [...parents, info], nextAncestors, `${jsonPath}.children[${index}]`);
      });
      return;
    }
    elementPlacements.set(uuid, { parents, jsonPath });
  }

  outliner.forEach((entry, index) => {
    visitEntry(entry, [], new Set(), `outliner[${index}]`);
  });

  groupRecords.forEach((record, index) => {
    const uuid = requiredUuid(record, { jsonPath: `groups[${index}]` });
    if (visited.has(uuid)) return;
    visited.add(uuid);
    groupInfos.set(uuid, parseGroup(uuid, record, [], `groups[${index}]`));
    diagnostics.push(diagnostic('warning', 'OUTLINER_UNREFERENCED_GROUP', `Group ${uuid} is absent from the outliner and was retained at root`, {
      jsonPath: `groups[${index}]`,
      details: { nodeUuid: uuid },
    }));
  });
  elementRecords.forEach((record, index) => {
    const uuid = requiredUuid(record, { jsonPath: `elements[${index}]` });
    if (visited.has(uuid)) return;
    visited.add(uuid);
    elementPlacements.set(uuid, { parents: [], jsonPath: `elements[${index}]` });
    diagnostics.push(diagnostic('warning', 'OUTLINER_UNREFERENCED_ELEMENT', `Element ${uuid} is absent from the outliner and was retained at root`, {
      elementUuid: uuid,
      groupPath: [],
      jsonPath: `elements[${index}]`,
    }));
  });

  const groups = groupRecords.map((record, index) => {
    const uuid = requiredUuid(record, { jsonPath: `groups[${index}]` });
    const info = groupInfos.get(uuid);
    if (info === undefined) throw new M2SError('INTERNAL_ERROR', `Group placement ${uuid} is missing`);
    return info;
  });
  const elements = elementRecords.map((record, index) => {
    const uuid = requiredUuid(record, { jsonPath: `elements[${index}]` });
    const placement = elementPlacements.get(uuid);
    if (placement === undefined) throw new M2SError('INTERNAL_ERROR', `Element placement ${uuid} is missing`);
    return parseElement(record, index, placement, textures.normalized, textures.uuids, diagnostics);
  });
  const exportedElementCount = elements.filter((element) => element.export).length;
  if (exportedElementCount === 0) throw new M2SError('MODEL_EMPTY', 'bbmodel has no export-enabled elements');
  const name = nodeName(root, 'model', { jsonPath: 'name' });
  const model: NormalizedModel = {
    formatVersion: '5.0',
    modelFormat: 'free',
    name,
    metadata: meta,
    elements,
    groups,
    textures: textures.normalized,
    source: {
      elementCount: elements.length,
      groupCount: groups.length,
      textureCount: textures.normalized.length,
      exportedElementCount,
    },
  };
  return { model, diagnostics };
}
