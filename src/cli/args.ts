import { M2SError } from '../core/diagnostics.js';

export type CliOptionValue = string | boolean;

export interface CliInvocation {
  readonly command: string;
  readonly positionals: readonly string[];
  readonly options: Readonly<Record<string, CliOptionValue>>;
}

const BOOLEAN_OPTIONS = new Set([
  'all',
  'anchor',
  'bounding-box',
  'conflicts',
  'force',
  'grid',
  'ground',
  'help',
  'json',
]);

const VALUE_OPTIONS = new Set([
  'structures',
  'fractional-mode',
  'ground-level',
  'layer',
  'orientation',
  'origin',
  'out',
  'palette',
  'preset',
  'scenario',
  'seed',
  'target-height',
  'terrain-mode',
  'tolerance',
  'uniform-scale',
  'units-per-block',
]);

export const COMMANDS = [
  'check',
  'convert',
  'inspect',
  'preview',
  'batch',
  'pack',
  'validate-pack',
  'simulate',
  'verify',
] as const;

function usage(message: string): never {
  throw new M2SError('CLI_USAGE', message);
}

/** Small dependency-free parser; options may appear before or after positionals. */
export function parseCliArgs(argv: readonly string[]): CliInvocation {
  const positionals: string[] = [];
  const options: Record<string, CliOptionValue> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === undefined) continue;
    if (argument === '-h') {
      options.help = true;
      continue;
    }
    if (!argument.startsWith('--')) {
      positionals.push(argument);
      continue;
    }
    const equal = argument.indexOf('=');
    let name = argument.slice(2, equal < 0 ? undefined : equal);
    const inlineValue = equal < 0 ? undefined : argument.slice(equal + 1);
    let value: CliOptionValue;
    if (name.startsWith('no-') && BOOLEAN_OPTIONS.has(name.slice(3))) {
      name = name.slice(3);
      value = false;
      if (inlineValue !== undefined) usage(`Option --no-${name} does not take a value`);
    } else if (BOOLEAN_OPTIONS.has(name)) {
      value = inlineValue === undefined ? true : inlineValue === 'true';
      if (inlineValue !== undefined && inlineValue !== 'true' && inlineValue !== 'false') {
        usage(`Option --${name} expects true or false`);
      }
    } else if (VALUE_OPTIONS.has(name)) {
      const selected = inlineValue ?? argv[index + 1];
      if (selected === undefined || !selected.trim() || (inlineValue === undefined && selected.startsWith('--'))) {
        usage(`Option --${name} requires a value`);
      }
      if (inlineValue === undefined) index += 1;
      value = selected;
    } else {
      usage(`Unknown option: --${name}`);
    }
    if (Object.prototype.hasOwnProperty.call(options, name)) usage(`Option --${name} was supplied more than once`);
    options[name] = value;
  }
  const command = positionals.shift();
  if (command === undefined) {
    if (options.help === true) return { command: 'help', positionals: [], options };
    usage('A command is required. Run m2s --help for usage.');
  }
  if (command === 'help') return { command: 'help', positionals, options };
  if (!(COMMANDS as readonly string[]).includes(command)) usage(`Unknown command: ${command}`);
  return { command, positionals, options: Object.freeze(options) };
}

export function stringOption(invocation: CliInvocation, name: string): string | undefined {
  const value = invocation.options[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') usage(`Option --${name} requires a value`);
  return value;
}

export function booleanOption(invocation: CliInvocation, name: string, fallback = false): boolean {
  const value = invocation.options[name];
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') usage(`Option --${name} is a Boolean flag`);
  return value;
}

export function numberOption(invocation: CliInvocation, name: string): number | undefined {
  const text = stringOption(invocation, name);
  if (text === undefined) return undefined;
  const value = Number(text);
  if (!Number.isFinite(value)) usage(`Option --${name} must be a finite number`);
  return value;
}

export function integerOption(invocation: CliInvocation, name: string): number | undefined {
  const value = numberOption(invocation, name);
  if (value !== undefined && !Number.isSafeInteger(value)) usage(`Option --${name} must be an integer`);
  return value;
}
