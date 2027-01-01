import { describe, expect, it } from 'vitest';
import { realpathSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { output } from '../../src/cli/files.js';

describe('output containment',()=>{
  it('rejects escaping writes even when overwriting is enabled',()=>{
    const root = mkdtempSync(join(realpathSync(tmpdir()),'output-'));
    const dir = join(root,'out');
    expect(()=>{ output(dir,true)('../escaped','data'); }).toThrow();
    symlinkSync(root,dir,'junction');
    expect(()=>{ output(dir,true)('escaped','data'); }).toThrow();
    expect(existsSync(join(root,'escaped'))).toBe(false);
  });
});
