import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execute } from '../../src/cli/commands.js';

describe('CLI pipeline', () => {
  it('converts and inspects a pine, renders previews and protects changed output', () => {
    const out = mkdtempSync(join(tmpdir(), 'm2s-'));
    const args = ['convert','examples/models/pine_01.bbmodel','--out',out,'--preset','spruce'];
    execute(args);
    execute(args);
    const file = join(out,'pine_01.mcstructure');
    expect(execute(['inspect',file])).toMatchObject({occupied:171, untouched:368});
    execute(['preview',file,'--out',out]);
    expect(readFileSync(join(out,'top.svg'),'utf8')).toContain('<svg');
    writeFileSync(file,'keep');
    expect(() => execute(args)).toThrow(/exists/);
    expect(readFileSync(file,'utf8')).toBe('keep');
  });
  it('rejects invalid flags and incompatible scaling', () => {
    expect(() => execute(['inspect','x','--force'])).toThrow(/force/);
    expect(() => execute(['check','examples/models/pine_01.bbmodel','--units-per-block','1','--target-height','11'])).toThrow();
  });
});
