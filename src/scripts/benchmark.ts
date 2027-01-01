import { cpus, totalmem } from 'node:os';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createMaterialResolver, encodeStructure, importBbmodel, voxelize } from '../index.js';

const rows:string[] = [];
const ms = (n:number) => n.toFixed(2);
for (const [x,y,z] of [[16,16,16],[32,32,32],[64,64,64],[64,128,64],[64,256,64]] as const) {
  for (const dense of [false,true]) {
    const cube = (from:number[],to:number[],i:number) => ({
      type:'cube',name:'stone',uuid:'aa000000-0000-4000-8000-00000000000'+String(i),from,to,m2s:{material:'stone'},
    });
    const elements = dense ? [cube([0,0,0],[x,y,z],0)] :
      [cube([0,0,0],[1,1,1],0),cube([x-1,y-1,z-1],[x,y,z],1)];
    const input = {meta:{format_version:'5.0',model_format:'free'},elements,outliner:elements.map(e=>e.uuid),groups:[],textures:[]};
    const start = performance.now();
    const {model} = importBbmodel(input);
    const imported = performance.now();
    const resolver = createMaterialResolver({preset:'stone'});
    const mapped = new Map(model.elements.map(e=>[e,resolver(e,model)]));
    const resolved = performance.now();
    const result = voxelize(model,{unitsPerBlock:1},e=>mapped.get(e) ?? resolver(e,model));
    const voxelized = performance.now();
    const bytes = encodeStructure(result.structure);
    const end = performance.now();
    rows.push('| '+[[x,y,z].join('×'),dense?'dense':'sparse',result.report.occupied,bytes.length,
      ms(imported-start),ms(resolved-imported),ms(voxelized-resolved),ms(end-voxelized),ms(end-start),
      ms(process.resourceUsage().maxRSS/1024)].join(' | ')+' |');
  }
}
const report = [
  '# Local benchmark','',
  [process.platform,process.arch,process.version,cpus()[0]?.model,ms(totalmem()/2**30)+' GiB RAM'].join(' / '),'',
  'One sequential pass per synthetic fixture. Sparse cases use two opposite corners. Times in milliseconds include validation of in-memory input and exclude disk I/O. Peak RSS is cumulative across cases. Throughput includes fixture construction.','',
  '| Size | Fill | Occupied | Bytes | Import | Materials | Voxelize | Encode | Total | Peak MiB |',
  '|---|---|---|---|---|---|---|---|---|---|',...rows,'',
  'Sequential throughput '+ms(rows.length/process.uptime())+' models/s including process startup.','',
].join('\n');
writeFileSync('docs/BENCHMARKS.md',report);
console.log(report);
