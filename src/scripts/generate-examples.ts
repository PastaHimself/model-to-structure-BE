import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { output, read, packFiles } from '../cli/files.js';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { M2SError, type Diagnostic } from '../core/diagnostics.js';
import { convertBbmodelJson } from '../core/engine.js';
import { isRecord, isUnknownArray } from '../core/importer/validation.js';
import { createMaterialResolver } from '../core/materials/index.js';
import type { ModelSourceMetadata } from '../core/model.js';
import {
  generateBehaviorPack,
  parseBehaviorPackConfig,
  validateBehaviorPackFiles,
  type PackValidationReport,
} from '../core/pack/index.js';
import {
  generatePreview,
  type PreviewArtifact,
  type PreviewCounts,
} from '../core/preview/index.js';
import { decodeStructure, encodeStructure } from '../core/structure/index.js';
import { compareStrings, type Vec3 } from '../core/types.js';
import type { ConversionReport } from '../core/voxelization/types.js';

const IDENTIFIER = /^[a-z0-9_]+$/;
const defaultProjectRoot = fileURLToPath(new URL('../../', import.meta.url));

export interface ExampleBatchEntry {
  readonly id: string;
  readonly model: string;
  readonly materials: unknown;
  readonly unitsPerBlock: number;
}

export interface ExampleBatchConfig {
  readonly unitsPerBlock: number;
  readonly examples: readonly ExampleBatchEntry[];
}

export interface ExampleReport {
  readonly id: string;
  readonly model: {
    readonly path: string;
    readonly sha256: string;
    readonly source: ModelSourceMetadata;
  };
  readonly structure: {
    /** Path relative to the example output directory. */
    readonly path: string;
    readonly bytes: number;
    readonly sha256: string;
    readonly size: Vec3;
  };
  readonly conversion: ConversionReport;
  readonly diagnostics: readonly Diagnostic[];
  readonly previews: {
    /** Paths relative to the example output directory. */
    readonly html: string;
    readonly svg: string;
    readonly data: string;
    readonly counts: PreviewCounts;
    readonly layers: number;
  };
}

export interface ExamplesSummary {
  readonly format: 'm2s-examples-v1';
  readonly examples: readonly ExampleReport[];
  readonly pack: {
    readonly config: string;
    readonly directory: string;
    readonly validation: PackValidationReport;
    readonly featureRuleId: string;
    readonly headerUuid: string;
    readonly moduleUuid: string;
    readonly totalBytes: number;
  };
}

export interface GenerateExamplesOptions {
  readonly projectRoot?: string;
  /** Dedicated generated directory. Relative values resolve from projectRoot. */
  readonly outputDirectory?: string;
}

export interface ExamplesGenerationResult {
  readonly examples: readonly ExampleReport[];
  readonly pack: PackValidationReport;
  /** Sorted output files, using relative POSIX paths. */
  readonly files: readonly string[];
}

interface GeneratedExample {
  readonly report: ExampleReport;
  readonly bytes: Uint8Array;
  readonly preview: PreviewArtifact;
}

function invalid(message: string, jsonPath: string): never {
  throw new M2SError('EXAMPLES_CONFIG_INVALID', `${jsonPath}: ${message}`, { jsonPath });
}

function objectAt(value: unknown, jsonPath: string): Record<string, unknown> {
  if (!isRecord(value)) invalid('expected an object', jsonPath);
  return value;
}

function stringAt(value: unknown, jsonPath: string): string {
  if (typeof value !== 'string' || value.length === 0) invalid('expected a non-empty string', jsonPath);
  return value;
}

function modelPathAt(value: unknown, jsonPath: string): string {
  const path = stringAt(value, jsonPath);
  const segments = path.split('/');
  if (!path.endsWith('.bbmodel') || path.includes(':') || path.startsWith('/') || path.includes('\\') || path.includes('\0') ||
      segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) {
    invalid('expected a safe relative .bbmodel path', jsonPath);
  }
  return path;
}

/** Validate the external batch manifest without weakening its unknown JSON boundary. */
export function parseExampleBatch(input: unknown): ExampleBatchConfig {
  const root = objectAt(input, 'batch');
  if (root.formatVersion !== 1) invalid('formatVersion must be 1', 'batch.formatVersion');
  const unitsPerBlock = root.unitsPerBlock;
  if (typeof unitsPerBlock !== 'number' || !Number.isFinite(unitsPerBlock) || unitsPerBlock <= 0) {
    invalid('expected a positive finite number', 'batch.unitsPerBlock');
  }
  const value = root.examples;
  if (!isUnknownArray(value) || value.length === 0) invalid('expected a non-empty array', 'batch.examples');
  const identifiers = new Set<string>();
  const examples = value.map((entry, index): ExampleBatchEntry => {
    const jsonPath = `batch.examples[${index}]`;
    const raw = objectAt(entry, jsonPath);
    const id = stringAt(raw.id, `${jsonPath}.id`);
    if (!IDENTIFIER.test(id)) invalid('expected lowercase letters, digits, and underscores', `${jsonPath}.id`);
    if (identifiers.has(id)) invalid(`duplicate structure key ${id}`, `${jsonPath}.id`);
    identifiers.add(id);
    const scale = raw.unitsPerBlock === undefined ? unitsPerBlock : raw.unitsPerBlock;
    if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) invalid('expected a positive scale',jsonPath+'.unitsPerBlock');
    if (!('materials' in raw)) invalid('a material resolver configuration is required', `${jsonPath}.materials`);
    return {
      id,
      model: modelPathAt(raw.model, `${jsonPath}.model`),
      materials: raw.materials,
      unitsPerBlock: scale,
    };
  });
  examples.sort((left, right) => compareStrings(left.id, right.id));
  return { unitsPerBlock, examples };
}

function readJson(path: string): unknown {
  return JSON.parse(read(path).toString('utf8')) as unknown;
}

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  return Buffer.from(left).equals(Buffer.from(right));
}

function pathInDirectory(directory: string, path: string): string {
  return resolve(directory, ...path.split('/'));
}

function containsPath(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

function outputFiles(directory: string): string[] {
  const visit = (current: string): string[] => {
    const files: string[] = [];
    const entries = readdirSync(current, { withFileTypes: true })
      .sort((left, right) => compareStrings(left.name, right.name));
    for (const entry of entries) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) files.push(...visit(path));
      else if (entry.isFile()) files.push(relative(directory, path).split(sep).join('/'));
    }
    return files;
  };
  return visit(directory).sort(compareStrings);
}

function generateExample(
  entry: ExampleBatchEntry,
  unitsPerBlock: number,
  examplesDirectory: string,
): GeneratedExample {
  const sourcePath = pathInDirectory(examplesDirectory, entry.model);
  const sourceBytes = read(sourcePath);
  const resolver = createMaterialResolver(entry.materials);
  const converted = convertBbmodelJson(
    sourceBytes.toString('utf8'),
    { unitsPerBlock },
    resolver,
  );
  const error = converted.diagnostics.find((diagnostic) => diagnostic.severity === 'error');
  if (error !== undefined) {
    throw new M2SError('EXAMPLES_DIAGNOSTIC_ERROR', `${entry.id}: ${error.message}`, error);
  }

  const decoded = decodeStructure(converted.bytes);
  if (!equalBytes(encodeStructure(decoded), converted.bytes)) {
    throw new M2SError('EXAMPLES_ROUNDTRIP_MISMATCH', `${entry.id}: binary round-trip changed the structure`);
  }
  if (decoded.size.some((value, index) => value !== converted.report.dimensions[index])) {
    throw new M2SError('EXAMPLES_SIZE_MISMATCH', `${entry.id}: decoded and reported dimensions differ`);
  }
  const preview = generatePreview(converted.bytes, {
    title: `M2S example: ${entry.id}`,
    view: 'isometric',
    cellSize: 16,
    boundingBox: true,
    ground: converted.report.groundLevel,
    anchor: converted.report.transformedAnchor,
    conflicts: true,
  });
  const report: ExampleReport = {
    id: entry.id,
    model: {
      path: `examples/${entry.model}`,
      sha256: sha256(sourceBytes),
      source: converted.model.source,
    },
    structure: {
      path: `${entry.id}.mcstructure`,
      bytes: converted.bytes.byteLength,
      sha256: sha256(converted.bytes),
      size: decoded.size,
    },
    conversion: converted.report,
    diagnostics: converted.diagnostics,
    previews: {
      html: `previews/${entry.id}.html`,
      svg: `previews/${entry.id}.svg`,
      data: `previews/${entry.id}.json`,
      counts: preview.model.counts,
      layers: preview.layers.length,
    },
  };
  return { report, bytes: converted.bytes, preview };
}

function validateForestKeys(batch: ExampleBatchConfig, forestInput: unknown): void {
  const config = parseBehaviorPackConfig(forestInput);
  const expected = new Set(batch.examples.map((entry) => entry.id));
  const actual = new Set(config.assets.map((asset) => asset.structure));
  const unconventional = config.assets.find((asset) => asset.id !== asset.structure);
  if (unconventional !== undefined) {
    throw new M2SError('EXAMPLES_FOREST_MISMATCH', `Asset ${unconventional.id} must use the same id and structure key`);
  }
  const matches = config.assets.length === batch.examples.length && expected.size === actual.size &&
    [...expected].every((id) => actual.has(id));
  if (!matches) {
    throw new M2SError('EXAMPLES_FOREST_MISMATCH', 'forest.json structure keys must exactly match materials.json example ids', {
      details: {
        examples: [...expected].sort(compareStrings),
        structures: [...actual].sort(compareStrings),
      },
    });
  }
}

/** Generate every artifact in memory, validate it, then update generated files individually. */
export function generateExamples(options: GenerateExamplesOptions = {}): ExamplesGenerationResult {
  const projectRoot = resolve(options.projectRoot ?? defaultProjectRoot);
  const examplesDirectory = join(projectRoot, 'examples');
  const outputDirectory = options.outputDirectory === undefined
    ? join(projectRoot, 'build', 'examples')
    : resolve(projectRoot, options.outputDirectory);
  if (containsPath(outputDirectory, examplesDirectory) || containsPath(examplesDirectory, outputDirectory)) {
    throw new M2SError('EXAMPLES_OUTPUT_UNSAFE', 'The output directory must not contain the editable examples directory');
  }

  const batch = parseExampleBatch(readJson(join(examplesDirectory, 'materials.json')));
  const forestInput = readJson(join(examplesDirectory, 'forest.json'));
  validateForestKeys(batch, forestInput);
  const generated = batch.examples.map((entry) => generateExample(entry, entry.unitsPerBlock, examplesDirectory));
  const structures = Object.fromEntries(generated.map((example) => [example.report.id, example.bytes] as const));
  const pack = generateBehaviorPack(forestInput, structures);
  const packValidation = validateBehaviorPackFiles(pack.files);
  if (packValidation.structures !== generated.length) {
    throw new M2SError('EXAMPLES_PACK_MISMATCH', 'Validated pack structure count does not match the batch');
  }

  const write = output(outputDirectory,true);
  const writeJson = (name:string, value:unknown) => { write(name,JSON.stringify(value,null,2)+'\n'); };
  for (const {report,bytes,preview} of generated) {
    write(report.structure.path,bytes);
    writeJson('reports/'+report.id+'.json',report);
    write(report.previews.html,preview.html);
    write(report.previews.svg,preview.views.isometric);
    writeJson(report.previews.data,preview.data);
  }
  for (const file of pack.files) write('forest_bp/'+file.path,file.data);
  const writtenValidation = validateBehaviorPackFiles(packFiles(join(outputDirectory,'forest_bp')));
  if (writtenValidation.structures !== generated.length) {
    throw new M2SError('EXAMPLES_PACK_MISMATCH', 'Written pack structure count does not match the batch');
  }

  const reports = generated.map((example) => example.report);
  const summary: ExamplesSummary = {
    format: 'm2s-examples-v1',
    examples: reports,
    pack: {
      config: 'examples/forest.json',
      directory: 'forest_bp',
      validation: writtenValidation,
      featureRuleId: pack.featureRuleId,
      headerUuid: pack.headerUuid,
      moduleUuid: pack.moduleUuid,
      totalBytes: pack.totalBytes,
    },
  };
  writeJson('reports/summary.json',summary);
  return { examples: reports, pack: writtenValidation, files: outputFiles(outputDirectory) };
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && resolve(invokedPath) === fileURLToPath(import.meta.url)) {
  try {
    const result = generateExamples();
    console.log(`Generated ${String(result.examples.length)} examples; validated forest_bp with ${String(result.pack.files)} files.`);
    console.log('Artifacts: build/examples (structures, reports, previews, forest_bp)');
  } catch (error: unknown) {
    console.error(error);
    process.exitCode = 1;
  }
}
