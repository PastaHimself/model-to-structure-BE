import { simulate } from '../core/simulation.js';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertBbmodelJson, createMaterialResolver, decodeStructure, generateBehaviorPack, LIMITS, M2SError, parseBehaviorPackConfig, renderPreviewHtml, renderPreviewSvg, validateBehaviorPackFiles, type Vec3 } from '../index.js';
import { booleanOption, integerOption, numberOption, parseCliArgs, stringOption } from './args.js';
import { output, packFiles, read } from './files.js';

const conversion = 'preset palette units-per-block uniform-scale target-height origin ground-level fractional-mode terrain-mode tolerance';
const allowed: Record<string,string> = {
  check: conversion, convert: conversion+' out force', batch: conversion+' out force',
  inspect:'', preview:'out force grid bounding-box ground anchor conflicts layer',
  pack:'out force structures', 'validate-pack':'', simulate:'seed orientation scenario origin', verify:'all',
};
function usage(message:string): never { throw new M2SError('CLI_USAGE',message); }
function vector(text:string): Vec3 {
  const values = text.split(',');
  if (values.length !== 3 || values.some(v=>!v.trim() || !Number.isFinite(Number(v)))) usage('Expected --origin x,y,z');
  return [Number(values[0]),Number(values[1]),Number(values[2])];
}
function json(path:string): unknown { return JSON.parse(read(path).toString('utf8')); }

export function execute(argv: string[]): unknown {
  const args = parseCliArgs(argv);
  const {command,positionals} = args;
  const flag = (key:string) => booleanOption(args,key);
  const str = (key:string) => stringOption(args,key);
  if (command === 'help' || flag('help')) return Object.entries(allowed).map(([name,options]) =>
    'm2s '+name+(name==='verify'?'':' <input>')+options.split(' ').filter(Boolean).map(k=>' --'+k).join('')+' [--json]').join('\n');
  for (const key of Object.keys(args.options)) {
    if (key !== 'json' && !allowed[command]?.split(' ').includes(key)) usage('Unsupported option --'+key);
  }
  if (command === 'verify') {
    if (positionals.length) usage('Expected verify --all');
    const result = spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/verify.js',import.meta.url))],{stdio:['ignore',2,2]});
    if (result.status !== 0) throw new M2SError('VERIFY_FAILED','See verification diagnostics');
    return {status:'PASS'};
  }
  const input = positionals[0];
  if (!input || positionals.length !== 1) usage('Expected one input path');
  const write = output(str('out') ?? 'build',flag('force'));
  if (command === 'validate-pack') return validateBehaviorPackFiles(packFiles(input));
  if (command === 'pack') {
    if (str('out')?.toLowerCase().endsWith('.mcpack')) usage('Use an output directory. Archive export is unsupported.');
    const raw = json(input);
    const structures = new Map<string,Uint8Array>();
    let remaining = LIMITS.maxPackOutputBytes;
    for (const {structure} of parseBehaviorPackConfig(raw).assets) {
      if (structures.has(structure)) continue;
      if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(structure)) usage('Unsafe structure key');
      const data = read(join(str('structures') ?? dirname(input),structure.endsWith('.mcstructure') ? structure : structure+'.mcstructure'),remaining);
      remaining -= data.length;
      structures.set(structure,data);
    }
    const pack = generateBehaviorPack(raw,Object.fromEntries(structures));
    const report = validateBehaviorPackFiles(pack.files);
    for (const file of pack.files) write(file.path,file.data);
    return report;
  }
  const origin = str('origin');
  if (command === 'simulate') {
    return {structure:basename(input),placement:simulate(read(input,LIMITS.maxNbtOutputBytes),{
      scenario:str('scenario') ?? 'flat',seed:integerOption(args,'seed') ?? 0,
      orientation:integerOption(args,'orientation') ?? 0,anchor:origin ? vector(origin) : [0,65,0],
    })};
  }
  if (command === 'inspect' || command === 'preview') {
    const bytes = read(input,LIMITS.maxNbtOutputBytes);
    const {size,palette,primary,worldOrigin,formatVersion} = decodeStructure(bytes);
    if (command === 'inspect') {
      let untouched = 0, air = 0;
      for (const i of primary) {
        if (i === -1) untouched++;
        else if (palette[i]?.name === 'minecraft:air') air++;
      }
      return {formatVersion,size,palette,worldOrigin,untouched,air,occupied:primary.length-untouched-air};
    }
    const opts = {grid:flag('grid'),boundingBox:flag('bounding-box'),ground:flag('ground'),anchor:flag('anchor'),conflicts:flag('conflicts')};
    const layer = integerOption(args,'layer');
    if (layer !== undefined) write('layer-'+String(layer)+'.svg',renderPreviewSvg(bytes,'layer',{...opts,layer}));
    else {
      for (const view of ['top','front','side','isometric'] as const) write(view+'.svg',renderPreviewSvg(bytes,view,opts));
      write('index.html',renderPreviewHtml(bytes,opts));
    }
    return {size,layer};
  }
  const palette = str('palette');
  if (palette && str('preset')) usage('Choose --palette or --preset');
  const resolver = createMaterialResolver(palette ? json(palette) : {preset:str('preset') ?? 'oak'});
  const scale = Object.fromEntries(['units-per-block','target-height','uniform-scale','ground-level','tolerance','fractional-mode','terrain-mode']
    .filter(k=>str(k)!==undefined).map(k=>[k.replace(/-([a-z])/g,m=>m.slice(1).toUpperCase()),k.endsWith('mode')?str(k):numberOption(args,k)]));
  if (!['units-per-block','target-height','uniform-scale'].some(k=>str(k)!==undefined)) scale.unitsPerBlock = 1;
  const options = {...scale,...(origin ? {origin:vector(origin)} : {})};
  const paths = command==='batch' ? readdirSync(input).filter(p=>p.endsWith('.bbmodel')).sort().map(p=>join(input,p)) : [input];
  if (!paths.length || paths.length>256 || new Set(paths.map(p=>p.toLowerCase())).size!==paths.length) usage('Expected 1–256 distinct models');
  const reports = paths.map(path=>{
    const name = basename(path,'.bbmodel');
    const {bytes,report,diagnostics} = convertBbmodelJson(read(path).toString('utf8'),options,resolver);
    if (command !== 'check') {
      write(name+'.mcstructure',bytes);
      write(name+'.report.json',JSON.stringify({report,diagnostics},null,2)+'\n');
    }
    return command==='batch' ? {name,occupied:report.occupied} : {name,report,diagnostics};
  });
  return command==='batch' ? reports : reports[0];
}
