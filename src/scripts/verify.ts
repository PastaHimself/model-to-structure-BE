import { simulateExamples } from './simulate-examples.js';
import { createHash } from 'node:crypto';
import { packFiles } from '../cli/files.js';
import { validateBehaviorPackFiles } from '../core/pack/index.js';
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
  const cli = process.env.npm_execpath;
  const args = ['run',script];
  if (script === 'test') args.push('--','--reporter=default','--reporter=json','--outputFile.json=build/reports/tests.json');
  const result = cli
    ? spawnSync(process.execPath,[cli,...args],{cwd:projectRoot,stdio:'inherit'})
    : spawnSync(npm,args,{cwd:projectRoot,stdio:'inherit',shell:process.platform==='win32'});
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

function exampleSnapshot(): string {
  const root = join(projectRoot,'build','examples');
  const hash = createHash('sha256');
  for (const {path,data} of packFiles(root).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)) {
    hash.update(JSON.stringify([path,data.length])).update(data);
  }
  return hash.digest('hex');
}

async function checkExamples(): Promise<void> {
  try {
    const root = join(projectRoot,'build','examples');
    const generate = () => {
      const result = spawnSync(process.execPath,[join(projectRoot,'dist/scripts/generate-examples.js')],{cwd:projectRoot,stdio:'inherit'});
      if (result.status !== 0) throw new Error('Example generation failed');
      const placements = simulateExamples(root);
      return {digest:exampleSnapshot(),placements};
    };
    const {digest,placements} = generate();
    if (digest !== generate().digest) throw new Error('Example outputs changed on repeat');
    checks.push({name:'Seeded placement invariants',status:'PASS',details:JSON.stringify(placements)});
    const pack = validateBehaviorPackFiles(packFiles(join(root,'forest_bp')));
    const models = packFiles(root).filter(f=>!f.path.includes('/') && f.path.endsWith('.mcstructure'));
    if (models.length < 9 || pack.structures !== models.length) throw new Error('Incomplete library or pack');
    let bytes = 0;
    for (const file of models) {
      const id = file.path.slice(0,-'.mcstructure'.length);
      const decoded = decodeStructure(file.data);
      const independent = await nbt.parse(Buffer.from(file.data),'little');
      if (independent.metadata.size !== file.data.length || independent.type !== 'little' || !decoded.palette.length) throw new Error(file.path);
      bytes += file.data.length;
      for (const ext of ['svg','html']) {
        const preview = readFileSync(join(root,'previews',id+'.'+ext),'utf8');
        if (!preview.includes('<'+ext)) throw new Error('Missing preview for '+id);
      }
    }
    checks.push({name:'Examples, independent NBT, previews, pack and repeated output',status:'PASS',
      details:JSON.stringify({structures:models.length,bytes,features:pack.features,sha256:digest})});
  } catch (error) {
    checks.push({name:'Example pipeline',status:'FAIL',details:errorMessage(error)});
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
    formats: ['Blockbench 5 Generic Model cuboids','Bedrock little-endian v1','SVG','HTML','behavior pack manifest v2'],
    overall,
    checks,
    artifacts: [
      'build/reports/verification.json',
      'build/reports/verification.md', 'build/reports/tests.json', 'build/examples/reports/placements.json',
      'build/examples/', 'build/examples/forest_bp/', 'docs/BENCHMARKS.md', 'docs/LIMITATIONS.md',
      'tests/fixtures/house1.mcstructure',
    ],
  };
  mkdirSync(reportsDirectory, { recursive: true });
  writeFileSync(join(reportsDirectory, 'verification.json'), `${JSON.stringify(report, null, 2)}\n`);
  const rows = checks.map((check) => `| ${check.name} | ${check.status} | ${check.details.replaceAll('|', '\\|').replaceAll('\n', ' ')} |`).join('\n');
  writeFileSync(
    join(reportsDirectory, 'verification.md'),
    `# Verification Report\n\nProject: ${report.project} ${report.version}\nCommit: ${report.commit}\nNode: ${process.version}\nOS: ${process.platform} ${release()}\nOverall: **${overall}**\n\nFormats: ${report.formats.join(', ')}\n\nArtifacts: ${report.artifacts.join(', ')}\n\n| Check | Status | Details |\n| --- | --- | --- |\n${rows}\n`,
  );
  return overall;
}

function checkTestCoverage(): void {
  try {
    const data: unknown = JSON.parse(readFileSync(join(reportsDirectory,'tests.json'),'utf8'));
    if (!data || typeof data !== 'object' || !('numPassedTests' in data) || typeof data.numPassedTests !== 'number' ||
        !('numTotalTests' in data) || data.numTotalTests !== data.numPassedTests ||
        !('testResults' in data) || !Array.isArray(data.testResults)) throw new Error('Tests skipped or incomplete results');
    const results: unknown[] = data.testResults;
    for (const suite of ['unit','integration','regression','compatibility','property']) {
      if (!results.some(r=>typeof r === 'object' && r !== null && 'name' in r && typeof r.name === 'string' &&
        r.name.replaceAll('\\','/').includes('/tests/'+suite+'/'))) throw new Error('Missing tests for '+suite);
    }
    checks.push({name:'Required suites',status:'PASS',details:String(data.numPassedTests)+' tests across '+String(results.length)+' files'});
  } catch (error) {
    checks.push({name:'Required suites',status:'FAIL',details:errorMessage(error)});
  }
}

async function main(): Promise<void> {
  mkdirSync(reportsDirectory,{recursive:true});
  const typecheck = runCommand('Type checking', 'typecheck');
  const lint = runCommand('Lint', 'lint');
  const build = runCommand('Build', 'build');
  const tests = runCommand('Unit, integration, regression, and compatibility tests', 'test');
  if (typecheck && lint && build && tests) {
    checkTestCoverage();
    await checkBinaryCompatibility();
    await checkExamples();
  }
  else checks.push({ name: 'Independent binary decode and repeated-output determinism', status: 'FAIL', details: 'A required predecessor check failed' });
  checks.push({ name: 'Minecraft runtime loading', status: 'DEFERRED', details: 'Manual GUI/runtime testing is outside the offline boundary' });
  checks.push({ name: 'Blockbench GUI round-trip', status: 'DEFERRED', details: 'Manual GUI testing is outside the offline boundary' });
  checks.push({ name: 'Structure version 2 and compression', status: 'NOT IMPLEMENTED', details: 'Version 1 uncompressed output is implemented' });
  checks.push({ name: 'Rotated and mesh geometry', status: 'NOT IMPLEMENTED', details: 'Static axis-aligned cuboids only' });
  checks.push({name:'Texture matching and Blockbench plugin',status:'NOT IMPLEMENTED',details:'Explicit mappings only'});
  const overall = writeReports();
  console.log(`Verification ${overall}: build/reports/verification.md`);
  if (overall === 'FAIL') process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
