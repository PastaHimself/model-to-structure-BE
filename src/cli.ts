#!/usr/bin/env node
import { execute } from './cli/commands.js';
import { M2SError, errorMessage } from './core/diagnostics.js';

const args = process.argv.slice(2);
const json = args.includes('--json') || args.includes('--json=true');
try {
  const value = execute(args);
  console.log(json ? JSON.stringify(value) : typeof value === 'string' ? value : JSON.stringify(value,null,2));
} catch (error) {
  const issue = error instanceof M2SError ? error.toDiagnostic() :
    {code:error instanceof SyntaxError ? 'INVALID_JSON' : 'IO_ERROR',message:errorMessage(error)};
  if (json) console.log(JSON.stringify({error:issue}));
  else console.error(issue.code,issue.message);
  process.exitCode = issue.code==='CLI_USAGE' ? 2 : issue.code==='IO_ERROR' ? 3 : 1;
}
