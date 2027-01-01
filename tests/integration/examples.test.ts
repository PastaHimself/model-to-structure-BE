import { createHash } from 'node:crypto';
import { realpathSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { importBbmodel } from '../../src/core/importer/index.js';
import {
  parseBehaviorPackConfig,
  validateBehaviorPackFiles,
  type PackFile,
} from '../../src/core/pack/index.js';
import { decodeStructure, encodeStructure, indexForPosition } from '../../src/core/structure/index.js';
import {
  generateExamples,
  parseExampleBatch,
  type ExampleReport,
  type ExamplesGenerationResult,
} from '../../src/scripts/generate-examples.js';

const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const EXPECTED_IDS = [
  'boulder_layered',
  'boulder_small',
  'fallen_log',
  'pine_01',
  'pine_asymmetric',
  'pine_tall',
  'pine_wide',
  'rock_arch_small',
  'roots',
] as const;

interface GeneratedFixture {
  readonly directory: string;
  readonly result: ExamplesGenerationResult;
}

function generateFixture(label: string): GeneratedFixture {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), `m2s-examples-${label}-`));
  try {
    const result = generateExamples({ projectRoot, outputDirectory: directory });
    return { directory, result };
  } catch (error: unknown) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

function cleanup(fixture: GeneratedFixture): void {
  rmSync(fixture.directory, { recursive: true, force: true });
}

function pathIn(directory: string, path: string): string {
  return join(directory, ...path.split('/'));
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

function reportById(result: ExamplesGenerationResult, id: string): ExampleReport {
  const report = result.examples.find((candidate) => candidate.id === id);
  if (report === undefined) throw new Error(`Missing example report: ${id}`);
  return report;
}

function writtenPackFiles(fixture: GeneratedFixture): PackFile[] {
  const prefix = 'forest_bp/';
  return fixture.result.files
    .filter((path) => path.startsWith(prefix))
    .map((path) => ({
      path: path.slice(prefix.length),
      data: new Uint8Array(readFileSync(pathIn(fixture.directory, path))),
    }));
}

describe('offline example generation', () => {
  it('writes valid structures, reports, previews, and a re-readable forest pack', () => {
    const fixture = generateFixture('artifacts');
    try {
      const { directory, result } = fixture;
      expect(result.examples.map((report) => report.id)).toEqual(EXPECTED_IDS);
      expect(result.pack).toMatchObject({
        valid: true,
        structures: EXPECTED_IDS.length,
        featureRules: 1,
      });

      const batch = parseExampleBatch(readJson(join(projectRoot, 'examples', 'materials.json')));
      expect(batch.examples.map((entry) => entry.id)).toEqual(EXPECTED_IDS);
      const forest = parseBehaviorPackConfig(readJson(join(projectRoot, 'examples', 'forest.json')));
      expect(forest.assets.map((asset) => asset.structure).sort()).toEqual(EXPECTED_IDS);

      for (const report of result.examples) {
        const bytes = readFileSync(pathIn(directory, report.structure.path));
        const decoded = decodeStructure(bytes);
        expect(Buffer.from(encodeStructure(decoded)).equals(bytes)).toBe(true);
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(report.structure.sha256);
        expect(report.structure.bytes).toBe(bytes.byteLength);
        expect(report.structure.size).toEqual(decoded.size);
        expect(report.conversion.dimensions).toEqual(decoded.size);
        expect(report.conversion.coveredElements).toEqual([]);
        expect(report.conversion.disappearingElements).toEqual([]);
        expect(report.conversion.floatingComponents).toBe(0);
        expect(report.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([]);
        expect(readJson(pathIn(directory, `reports/${report.id}.json`))).toEqual(report);

        const html = readFileSync(pathIn(directory, report.previews.html), 'utf8');
        expect(html).toContain('data-preview-format="m2s-preview-v1"');
        expect(html).not.toContain('<script src');
        const svg = readFileSync(pathIn(directory, report.previews.svg), 'utf8');
        expect(svg).toContain(`data-size="${decoded.size.join(',')}"`);
        expect(readJson(pathIn(directory, report.previews.data))).toMatchObject({
          format: 'm2s-preview-v1',
          size: decoded.size,
        });

        const asset = forest.assets.find((candidate) => candidate.structure === report.id);
        if (asset === undefined) throw new Error(`Missing forest asset: ${report.id}`);
        const packedPath = `forest_bp/structures/${asset.structureId.replace(':', '/')}.mcstructure`;
        expect(readFileSync(pathIn(directory, packedPath)).equals(bytes)).toBe(true);
      }

      expect(validateBehaviorPackFiles(writtenPackFiles(fixture))).toEqual(result.pack);
      expect(readJson(pathIn(directory, 'reports/summary.json'))).toMatchObject({
        format: 'm2s-examples-v1',
        examples: result.examples,
        pack: { validation: result.pack },
      });
    } finally {
      cleanup(fixture);
    }
  });

  it('keeps the pine variants distinct and represents every requested prop', () => {
    const fixture = generateFixture('geometry');
    try {
      const { directory, result } = fixture;
      const original = reportById(result, 'pine_01');
      const tall = reportById(result, 'pine_tall');
      const wide = reportById(result, 'pine_wide');
      const asymmetric = reportById(result, 'pine_asymmetric');
      expect(original.conversion.dimensions).toEqual([7, 11, 7]);
      expect(tall.conversion.dimensions[1]).toBeGreaterThan(original.conversion.dimensions[1]);
      expect(wide.conversion.dimensions[0]).toBeGreaterThan(original.conversion.dimensions[0]);
      expect(wide.conversion.dimensions[2]).toBeGreaterThan(original.conversion.dimensions[2]);
      const pines = [original, tall, wide, asymmetric];
      expect(new Set(pines.map((report) => report.structure.sha256)).size).toBe(pines.length);
      expect(new Set(result.examples.map((report) => report.structure.sha256)).size).toBe(EXPECTED_IDS.length);

      const asymmetricModel = importBbmodel(readJson(join(projectRoot, 'examples', 'models', 'pine_asymmetric.bbmodel'))).model;
      const canopyCenters = asymmetricModel.elements
        .filter((element) => element.groupPath.includes('canopy'))
        .map((element) => [
          (element.bounds.min[0] + element.bounds.max[0]) / 2,
          (element.bounds.min[2] + element.bounds.max[2]) / 2,
        ].join(','));
      expect(canopyCenters.length).toBeGreaterThan(1);
      expect(new Set(canopyCenters).size).toBeGreaterThan(1);

      const small = reportById(result, 'boulder_small');
      const layered = reportById(result, 'boulder_layered');
      expect(small.conversion.occupied).toBeLessThan(layered.conversion.occupied);
      expect(small.conversion.paletteComplexity).toBeLessThan(layered.conversion.paletteComplexity);

      const log = reportById(result, 'fallen_log');
      expect(log.conversion.dimensions[0]).toBeGreaterThan(log.conversion.dimensions[1]);
      expect(log.conversion.dimensions[0]).toBeGreaterThan(log.conversion.dimensions[2]);
      expect(Object.keys(log.conversion.roleDistribution).sort()).toEqual(['branch_y', 'branch_z', 'trunk']);
      const roots = reportById(result, 'roots');
      expect(Object.keys(roots.conversion.roleDistribution).sort()).toEqual([
        'mangrove_roots',
        'muddy_mangrove_roots',
        'trunk',
      ]);

      const archReport = reportById(result, 'rock_arch_small');
      const arch = decodeStructure(readFileSync(pathIn(directory, archReport.structure.path)));
      const centerX = Math.floor(arch.size[0] / 2);
      const centerZ = Math.floor(arch.size[2] / 2);
      for (let y = 0; y < 4; y += 1) {
        expect(arch.primary[indexForPosition(arch.size, centerX, y, centerZ)]).toBe(-1);
      }
      expect(arch.primary[indexForPosition(arch.size, centerX, 4, centerZ)]).toBeGreaterThanOrEqual(0);
    } finally {
      cleanup(fixture);
    }
  });

  it('repeats byte-identically without rewriting pine_01', () => {
    const pinePath = join(projectRoot, 'examples', 'models', 'pine_01.bbmodel');
    const pineBefore = readFileSync(pinePath);
    const first = generateFixture('determinism-a');
    let second: GeneratedFixture | undefined;
    try {
      second = generateFixture('determinism-b');
      expect(second.result.files).toEqual(first.result.files);
      for (const path of first.result.files) {
        const left = readFileSync(pathIn(first.directory, path));
        const right = readFileSync(pathIn(second.directory, path));
        expect(left.equals(right), path).toBe(true);
      }
      expect(readFileSync(pinePath).equals(pineBefore)).toBe(true);
      const summary = readFileSync(pathIn(first.directory, 'reports/summary.json'), 'utf8');
      expect(summary).not.toContain(first.directory);
      expect(summary).not.toContain(second.directory);
    } finally {
      if (second !== undefined) cleanup(second);
      cleanup(first);
    }
  });
});
