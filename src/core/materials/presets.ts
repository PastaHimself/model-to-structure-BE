import { BUILTIN_PRESET_NAMES } from './types.js';
import { isRecord, normalizeToken, type UnknownRecord } from './utils.js';

function alias(material: string): UnknownRecord {
  return { material };
}

function block(name: string, states?: Readonly<Record<string, unknown>>): UnknownRecord {
  return { block: name, ...(states === undefined ? {} : { states }) };
}

function woodPreset(wood: string): Readonly<Record<string, unknown>> {
  const log = `minecraft:${wood}_log`;
  const leaves = `minecraft:${wood}_leaves`;
  return Object.freeze({
    air: block('minecraft:air'),
    trunk: block(log, { pillar_axis: 'y' }),
    log: alias('trunk'),
    wood: alias('trunk'),
    [wood]: alias('trunk'),
    [`${wood}_log`]: alias('trunk'),
    canopy: block(leaves, { persistent_bit: false, update_bit: false }),
    leaves: alias('canopy'),
    leaf: alias('canopy'),
    foliage: alias('canopy'),
    [`${wood}_leaves`]: alias('canopy'),
    ...(wood === 'mangrove' ? {
      mangrove_roots: block('minecraft:mangrove_roots'),
      muddy_mangrove_roots: block('minecraft:muddy_mangrove_roots'),
      roots: alias('mangrove_roots'),
    } : {}),
  });
}

const stoneMaterials: Readonly<Record<string, unknown>> = Object.freeze({
  air: block('minecraft:air'),
  stone: block('minecraft:stone'),
  rock: alias('stone'),
  cobblestone: block('minecraft:cobblestone'),
  mossy_cobblestone: block('minecraft:mossy_cobblestone'),
  mossy: alias('mossy_cobblestone'),
  stone_bricks: block('minecraft:stone_bricks'),
  bricks: alias('stone_bricks'),
  mossy_stone_bricks: block('minecraft:mossy_stone_bricks'),
  mossy_stone: alias('mossy_stone_bricks'),
  ladder: block('minecraft:ladder', { facing_direction: 0 }),
  stone_button: block('minecraft:stone_button', { facing_direction: 0 }),
});

/** Raw built-in palette definitions; resolvePalette validates and normalizes them. */
export const BUILTIN_PRESETS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = Object.freeze({
  oak: woodPreset('oak'),
  spruce: woodPreset('spruce'),
  birch: woodPreset('birch'),
  jungle: woodPreset('jungle'),
  dark_oak: woodPreset('dark_oak'),
  acacia: woodPreset('acacia'),
  mangrove: woodPreset('mangrove'),
  stone: stoneMaterials,
  mossy_stone: Object.freeze({
    ...stoneMaterials,
    mossy: alias('mossy_stone_bricks'),
    mossy_bricks: alias('mossy_stone_bricks'),
  }),
  snowy: Object.freeze({
    air: block('minecraft:air'),
    stone: block('minecraft:stone'),
    snow: block('minecraft:snow'),
    snowy: alias('snow'),
    snow_layer: block('minecraft:snow_layer', { covered_bit: false, height: 0 }),
    ice: block('minecraft:ice'),
    packed_ice: block('minecraft:packed_ice'),
  }),
  fantasy: Object.freeze({
    air: block('minecraft:air'),
    purpur: block('minecraft:purpur_block', { pillar_axis: 'y' }),
    fantasy: alias('purpur'),
    magic: alias('purpur'),
    end_stone: block('minecraft:end_stone'),
    glowstone: block('minecraft:glowstone'),
    sea_lantern: block('minecraft:sea_lantern'),
    amethyst: block('minecraft:amethyst_block'),
    mangrove_roots: block('minecraft:mangrove_roots'),
    muddy_mangrove_roots: block('minecraft:muddy_mangrove_roots'),
  }),
});

export function normalizePresetName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = normalizeToken(value);
  return BUILTIN_PRESET_NAMES.some((name) => name === normalized) ? normalized : undefined;
}

export function presetDefinition(value: unknown): Readonly<Record<string, unknown>> | undefined {
  const name = normalizePresetName(value);
  if (name === undefined) return undefined;
  const definition = BUILTIN_PRESETS[name];
  return isRecord(definition) ? definition : undefined;
}
