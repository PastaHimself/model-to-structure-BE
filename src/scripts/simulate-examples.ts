import { output, read } from '../cli/files.js';
import { LIMITS } from '../core/limits.js';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SIMULATION_SCENARIOS, simulate } from '../core/simulation.js';

export function simulateExamples(root: string) {
  const structures = readdirSync(root).filter(name=>name.endsWith('.mcstructure')).sort();
  const results = structures.flatMap((name,index)=>{
    const bytes = read(join(root,name),LIMITS.maxNbtOutputBytes);
    return SIMULATION_SCENARIOS.flatMap((scenario,scenarioIndex)=>
      [0,90,180,270].map((orientation,turn)=>{
        const seed = 40*index+4*scenarioIndex+turn;
        const result = simulate(bytes,{scenario,orientation,seed,anchor:[-1,65,15]});
        if (!Object.values(result.invariants).every(Boolean)) throw new Error('Placement invariant failed for '+name);
        return {file:name,result};
      }));
  });
  const accepted = results.filter(r=>r.result.accepted).length;
  const summary = {attempts:results.length,accepted,rejected:results.length-accepted};
  if (results.length<100 || !accepted || !summary.rejected) throw new Error('Missing placement coverage');
  output(root,true)('reports/placements.json',JSON.stringify({summary,results},null,2)+'\n');
  return summary;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(simulateExamples(fileURLToPath(new URL('../../build/examples/',import.meta.url))));
}
