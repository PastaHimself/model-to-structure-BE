import { linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LIMITS, M2SError, type PackFile } from '../index.js';

function safe(path: string): void {
  for (let p = resolve(path); p !== dirname(p); p = dirname(p)) {
    if (lstatSync(p,{throwIfNoEntry:false})?.isSymbolicLink()) throw new M2SError('UNSAFE_PATH',path);
  }
}

export function read(path: string, max: number = LIMITS.maxInputBytes): Buffer {
  safe(path);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > max) throw new M2SError('INVALID_FILE',path);
  return readFileSync(path);
}

export function output(root: string, force: boolean) {
  return (name: string, data: Uint8Array | string): void => {
    const path = resolve(root,name);
    if (!path.startsWith(resolve(root)+sep)) throw new M2SError('UNSAFE_PATH',name);
    safe(path);
    mkdirSync(dirname(path),{recursive:true});
    const old = lstatSync(path,{throwIfNoEntry:false});
    if (old) {
      if (!old.isFile()) throw new M2SError('INVALID_OUTPUT',path);
      if (old.size === Buffer.byteLength(data) && readFileSync(path).equals(Buffer.from(data))) return;
      if (!force) throw new M2SError('OUTPUT_EXISTS',path+' exists. Use --force to replace it.');
    }
    const temp = path+'.'+randomUUID();
    writeFileSync(temp,data,{flag:'wx'});
    if (force) renameSync(temp,path);
    else {
      try { linkSync(temp,path); } finally { unlinkSync(temp); }
    }
  };
}

export function packFiles(root: string): PackFile[] {
  let remaining = LIMITS.maxPackOutputBytes;
  const files: PackFile[] = [];
  function visit(dir: string, prefix: string, depth: number): void {
    safe(dir);
    if (depth > 8) throw new M2SError('INVALID_PACK',dir);
    for (const entry of readdirSync(dir,{withFileTypes:true})) {
      const file = join(dir,entry.name);
      const path = prefix+entry.name;
      if (entry.isDirectory()) visit(file,path+'/',depth+1);
      else {
        if (files.length >= 2048) throw new M2SError('INVALID_PACK','Too many files');
        const data = read(file,remaining);
        remaining -= data.length;
        files.push({path,data});
      }
    }
  }
  visit(root,'',0);
  return files;
}
