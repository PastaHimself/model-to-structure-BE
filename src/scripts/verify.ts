import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { release } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import nbt from 'prismarine-nbt';
import { decodeStructure, encodeStructure } from '../core/structure/index.js';
import { errorMessage } from '../core/diagnostics.js';

type Status = 'PASS' | 'FAIL' | 'WARNING' | 'DEFERRED' | 'NOT IMPLEMENTED';

interface Check {
  readonly name: string;
  readonly status: Status;
  readonly details: string;
}

const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const reportsDirectory = join(projectRoot, 'build', 'reports');
const checks: Check[] = [];

function runCommand(name: string, script: string): boolean {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npm, ['run', script], { cwd: projectRoot, stdio: 'inherit' });
  const passed = result.status === 0 && result.error === undefined;
  checks.push({
    name,
    status: passed ? 'PASS' : 'FAIL',
    details: `npm run ${script}; exit=${String(result.status)}; ${result.error?.message ?? 'completed'}`,
  });
  return passed;
}

function packageVersion(): string {
  const value: unknown = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'));
  if (typeof value === 'object' && value !== null && 'version' in value && typeof value.version === 'string') {
    return value.version;
  }
  return 'unknown';
}

function gitValue(args: readonly string[]): string {
  const result = spawnSync('git', args, { cwd: projectRoot, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : 'unavailable';
}

async function checkBinaryCompatibility(): Promise<void> {
  try {
    const fixture = new Uint8Array(readFileSync(join(projectRoot, 'tests', 'fixtures', 'house1.mcstructure')));
    const original = decodeStructure(fixture);
    const first = encodeStructure(original);
    const second = encodeStructure(original);
    if (Buffer.from(first).compare(Buffer.from(second)) !== 0) {
      throw new Error('Repeated encoding produced different bytes');
    }
    const decoded = decodeStructure(first);
    const independent = await nbt.parse(Buffer.from(first), 'little');
    if (independent.type !== 'little' || decoded.size.join(',') !== original.size.join(',')) {
      throw new Error('Independent binary validation mismatch');
    }
    checks.push({
      name: 'Independent binary decode and repeated-output determinism',
      status: 'PASS',
      details: `size=${decoded.size.join('x')}; palette=${String(decoded.palette.length)}; bytes=${String(first.length)}; prismarine=${independent.type}`,
    });
  } catch (error) {
    checks.push({ name: 'Independent binary decode and repeated-output determinism', status: 'FAIL', details: errorMessage(error) });
  }
}

function writeReports(): Status {
  const overall = checks.some((check) => check.status === 'FAIL') ? 'FAIL' : 'PASS';
  const report = {
    project: 'model-to-structure-be',
    version: packageVersion(),
    commit: gitValue(['rev-parse', 'HEAD']),
    dirty: gitValue(['status', '--porcelain']) !== '',
    environment: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
      osRelease: release(),
    },
    overall,
    checks,
    artifacts: [
      'build/reports/verification.json',
      'build/reports/verification.md',
      'tests/fixtures/house1.mcstructure',
    ],
  };
  mkdirSync(reportsDirectory, { recursive: true });
  writeFileSync(join(reportsDirectory, 'verification.json'), `${JSON.stringify(report, null, 2)}\n`);
  const rows = checks.map((check) => `| ${check.name} | ${check.status} | ${check.details.replaceAll('|', '\\|').replaceAll('\n', ' ')} |`).join('\n');
  writeFileSync(
    join(reportsDirectory, 'verification.md'),
    `# Verification Report\n\nProject: ${report.project} ${report.version}\nCommit: ${report.commit}\nNode: ${process.version}\nOS: ${process.platform} ${release()}\nOverall: **${overall}**\n\n| Check | Status | Details |\n| --- | --- | --- |\n${rows}\n`,
  );
  return overall;
}

async function main(): Promise<void> {
  const typecheck = runCommand('Type checking', 'typecheck');
  const lint = runCommand('Lint', 'lint');
  const build = runCommand('Build', 'build');
  const tests = runCommand('Unit, integration, regression, and compatibility tests', 'test');
  if (typecheck && lint && build && tests) await checkBinaryCompatibility();
  else checks.push({ name: 'Independent binary decode and repeated-output determinism', status: 'FAIL', details: 'A required predecessor check failed' });
  checks.push({ name: 'Minecraft runtime loading', status: 'DEFERRED', details: 'Manual GUI/runtime testing is outside the offline boundary' });
  checks.push({ name: 'Blockbench GUI round-trip', status: 'DEFERRED', details: 'Manual GUI testing is outside the offline boundary' });
  checks.push({ name: 'Structure version 2 and compression', status: 'NOT IMPLEMENTED', details: 'Version 1 uncompressed output is implemented' });
  checks.push({ name: 'Rotated and mesh geometry', status: 'NOT IMPLEMENTED', details: 'Static axis-aligned cuboids only' });
  const overall = writeReports();
  console.log(`Verification ${overall}: build/reports/verification.md`);
  if (overall === 'FAIL') process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
