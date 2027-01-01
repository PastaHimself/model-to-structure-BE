import { M2SError } from '../diagnostics.js';
import { permutationKey, type BlockPermutation } from '../structure/index.js';

/**
 * Built-in colors are deliberately small, deterministic preview swatches, not texture extracts.
 * Names without a namespace are aliases for the original voxelization presets.
 */
export const PREVIEW_BLOCK_COLORS: Readonly<Record<string, string>> = Object.freeze({
  'minecraft:air': '#dff4ff',
  'minecraft:stone': '#7f7f7f',
  'minecraft:cobblestone': '#666666',
  'minecraft:mossy_cobblestone': '#5f6f4a',
  'minecraft:cobbled_deepslate': '#555b60',
  'minecraft:deepslate': '#4f4f56',
  'minecraft:dirt': '#866043',
  'minecraft:grass_block': '#78a94f',
  'minecraft:grass': '#78a94f',
  'minecraft:podzol': '#715138',
  'minecraft:sand': '#ddd3a0',
  'minecraft:sandstone': '#d7c58d',
  'minecraft:gravel': '#8b8580',
  'minecraft:clay': '#a5a8b5',
  'minecraft:snow': '#f4f8fb',
  'minecraft:snow_layer': '#f4f8fb',
  'minecraft:ice': '#a9d9ef',
  'minecraft:packed_ice': '#8fc9e8',
  'minecraft:water': '#3978b8',
  'minecraft:lava': '#e25822',
  'minecraft:bedrock': '#515151',
  'minecraft:obsidian': '#17152d',
  'minecraft:netherrack': '#6f3038',
  'minecraft:end_stone': '#d9e46d',
  'minecraft:purpur_block': '#a97bc2',
  'minecraft:glowstone': '#f6d36b',
  'minecraft:sea_lantern': '#b7e4df',
  'minecraft:amethyst_block': '#9b7bd4',
  'minecraft:oak_log': '#9b7653',
  'minecraft:oak_wood': '#9b7653',
  'minecraft:spruce_log': '#625039',
  'minecraft:birch_log': '#d7d2b4',
  'minecraft:jungle_log': '#8b6845',
  'minecraft:acacia_log': '#9b683e',
  'minecraft:dark_oak_log': '#60462f',
  'minecraft:mangrove_log': '#756044',
  'minecraft:mangrove_roots': '#756044',
  'minecraft:muddy_mangrove_roots': '#66503a',
  'minecraft:cherry_log': '#d7a5a0',
  'minecraft:crimson_stem': '#7d3c4b',
  'minecraft:warped_stem': '#3d8b87',
  'minecraft:oak_leaves': '#4f7f3f',
  'minecraft:spruce_leaves': '#396b4a',
  'minecraft:birch_leaves': '#6f9f4d',
  'minecraft:jungle_leaves': '#3f7f35',
  'minecraft:acacia_leaves': '#6b8f3d',
  'minecraft:dark_oak_leaves': '#3f6b35',
  'minecraft:mangrove_leaves': '#4f7f45',
  'minecraft:cherry_leaves': '#e5a9c5',
  'minecraft:azalea_leaves': '#4f7f3f',
  'minecraft:oak_planks': '#b58b5a',
  'minecraft:spruce_planks': '#806043',
  'minecraft:birch_planks': '#d7c58d',
  'minecraft:jungle_planks': '#b67d4f',
  'minecraft:acacia_planks': '#b86f45',
  'minecraft:dark_oak_planks': '#66452e',
  'minecraft:mangrove_planks': '#8b5745',
  'minecraft:cherry_planks': '#e0b4b0',
  'minecraft:crimson_planks': '#7d3c4b',
  'minecraft:warped_planks': '#3d8b87',
  'minecraft:planks': '#b58b5a',
  'minecraft:oak_stairs': '#b58b5a',
  'minecraft:spruce_stairs': '#806043',
  'minecraft:birch_stairs': '#d7c58d',
  'minecraft:jungle_stairs': '#b67d4f',
  'minecraft:acacia_stairs': '#b86f45',
  'minecraft:dark_oak_stairs': '#66452e',
  'minecraft:stone_stairs': '#7f7f7f',
  'minecraft:cobblestone_stairs': '#666666',
  'minecraft:brick_block': '#9b4e3f',
  'minecraft:bricks': '#9b4e3f',
  'minecraft:brick_stairs': '#9b4e3f',
  'minecraft:stonebrick': '#7d7d7d',
  'minecraft:stone_bricks': '#7d7d7d',
  'minecraft:mossy_stone_bricks': '#6f7f5f',
  'minecraft:stone_brick_stairs': '#7d7d7d',
  'minecraft:ladder': '#9b7653',
  'minecraft:stone_button': '#7f7f7f',
  'minecraft:glass': '#bfe8f2',
  'minecraft:glass_pane': '#bfe8f2',
  'minecraft:wooden_door': '#a87545',
  'minecraft:oak_door': '#a87545',
  'minecraft:iron_door': '#c4c4c4',
  'minecraft:trapdoor': '#a87545',
  'minecraft:wooden_trapdoor': '#a87545',
  'minecraft:chest': '#a66d35',
  'minecraft:ender_chest': '#28644f',
  'minecraft:bed': '#c93f4d',
  'minecraft:white_bed': '#e9e9e9',
  'minecraft:red_bed': '#c93f4d',
  'minecraft:soul_torch': '#55d9d0',
  'minecraft:torch': '#f4c542',
  'minecraft:lantern': '#f4c542',
  'minecraft:structure_block': '#8b5fbf',
  'minecraft:structure_void': '#d7d7d7',
  'minecraft:command_block': '#b57545',
  'minecraft:repeating_command_block': '#9b59b5',
  'minecraft:chain_command_block': '#4f9b8b',
  'minecraft:wool': '#e9e9e9',
  'minecraft:carpet': '#e9e9e9',
  'minecraft:concrete': '#e9e9e9',
  'minecraft:concrete_powder': '#e9e9e9',
  'minecraft:stained_glass': '#e9e9e9',
  'minecraft:stained_glass_pane': '#e9e9e9',
  stone: '#7f7f7f',
  cobblestone: '#666666',
  dirt: '#866043',
  grass: '#78a94f',
  trunk: '#9b7653',
  log: '#9b7653',
  leaves: '#4f7f3f',
  planks: '#b58b5a',
  glass: '#bfe8f2',
  water: '#3978b8',
  lava: '#e25822',
  sand: '#ddd3a0',
  snow: '#f4f8fb',
  air: '#dff4ff',
});

/** Backwards-friendly short name for the built-in swatch table. */
export const PRESET_BLOCK_COLORS = PREVIEW_BLOCK_COLORS;

/** Exact fallback algorithm, also shown in the standalone HTML legend. */
export const CUSTOM_BLOCK_COLOR_FALLBACK =
  'Custom blocks use FNV-1a (32-bit) of the stable permutation key, then HSL: ' +
  'hue = hash mod 360, saturation = 45 + ((hash >>> 9) mod 31)%, ' +
  'lightness = 35 + ((hash >>> 17) mod 31)%, converted to an RGB hex swatch.';

const STATE_COLORS: Readonly<Record<string, string>> = Object.freeze({
  white: '#e9e9e9',
  orange: '#e87f32',
  magenta: '#c74ebd',
  light_blue: '#6eaad8',
  yellow: '#e5c84b',
  lime: '#70b919',
  pink: '#e8a4b8',
  gray: '#626262',
  light_gray: '#9a9a9a',
  cyan: '#3aaeb5',
  purple: '#7d4db3',
  blue: '#4654b8',
  brown: '#72513a',
  green: '#587f35',
  red: '#b53a3a',
  black: '#282828',
});

const WOOD_COLORS: Readonly<Record<string, string>> = Object.freeze({
  oak: '#b58b5a',
  spruce: '#806043',
  birch: '#d7c58d',
  jungle: '#b67d4f',
  acacia: '#b86f45',
  dark_oak: '#66452e',
  mangrove: '#8b5745',
  cherry: '#e0b4b0',
  crimson: '#7d3c4b',
  warped: '#3d8b87',
});

const COLOR_PATTERN = /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|[a-zA-Z]{1,32}|(?:rgb|rgba|hsl|hsla)\([0-9.,%+\-\s]+\)|transparent|none)$/;

export function assertPreviewColor(value: string): string {
  if (!COLOR_PATTERN.test(value)) {
    throw new M2SError('PREVIEW_COLOR_INVALID', `Invalid preview color: ${value}`);
  }
  return value;
}

function hashString(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function hslToHex(hue: number, saturation: number, lightness: number): string {
  const s = saturation / 100;
  const l = lightness / 100;
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const section = hue / 60;
  const x = chroma * (1 - Math.abs((section % 2) - 1));
  const [red, green, blue] = section < 1
    ? [chroma, x, 0]
    : section < 2
      ? [x, chroma, 0]
      : section < 3
        ? [0, chroma, x]
        : section < 4
          ? [0, x, chroma]
          : section < 5
            ? [x, 0, chroma]
            : [chroma, 0, x];
  const match = l - chroma / 2;
  const channel = (value: number | undefined): string => {
    if (value === undefined) throw new M2SError('INTERNAL_ERROR', 'Color channel is missing');
    return Math.round((value + match) * 255).toString(16).padStart(2, '0');
  };
  return `#${channel(red)}${channel(green)}${channel(blue)}`;
}

/** Return the documented deterministic fallback for a custom block or permutation. */
export function fallbackBlockColor(block: BlockPermutation | string): string {
  const key = typeof block === 'string' ? block : permutationKey(block);
  const hash = hashString(key);
  const hue = hash % 360;
  const saturation = 45 + ((hash >>> 9) % 31);
  const lightness = 35 + ((hash >>> 17) % 31);
  return hslToHex(hue, saturation, lightness);
}

function ownOverride(overrides: Readonly<Record<string, string>>, key: string): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(overrides, key)) return undefined;
  const value = overrides[key];
  return value === undefined ? undefined : assertPreviewColor(value);
}

function stateColor(permutation: BlockPermutation): string | undefined {
  const color = permutation.states.color;
  if (typeof color === 'string') {
    const swatch = STATE_COLORS[color];
    if (swatch !== undefined) return swatch;
  }
  const wood = permutation.states.wood_type;
  if (typeof wood === 'string' && (permutation.name.includes('planks') || permutation.name.includes('stairs'))) {
    const swatch = WOOD_COLORS[wood];
    if (swatch !== undefined) return swatch;
  }
  return undefined;
}

export interface ResolvedPreviewColor {
  readonly color: string;
  readonly fallback: boolean;
}

/** Resolve overrides, known presets/state swatches, then the documented custom fallback. */
export function resolveBlockColor(
  permutation: BlockPermutation,
  overrides: Readonly<Record<string, string>> = {},
): ResolvedPreviewColor {
  const key = permutationKey(permutation);
  const overridden = ownOverride(overrides, key) ?? ownOverride(overrides, permutation.name);
  if (overridden !== undefined) return { color: overridden, fallback: false };
  const fromState = stateColor(permutation);
  if (fromState !== undefined) return { color: fromState, fallback: false };
  const known = PREVIEW_BLOCK_COLORS[permutation.name];
  if (known !== undefined) return { color: known, fallback: false };
  return { color: fallbackBlockColor(permutation), fallback: true };
}

/** Convenience API for callers that only need a CSS color string. */
export function colorForBlock(
  block: BlockPermutation | string,
  overrides: Readonly<Record<string, string>> = {},
): string {
  if (typeof block === 'string') {
    const overridden = ownOverride(overrides, block);
    if (overridden !== undefined) return overridden;
    return PREVIEW_BLOCK_COLORS[block] ?? fallbackBlockColor(block);
  }
  return resolveBlockColor(block, overrides).color;
}

/** Shade hex swatches for isometric faces; non-hex CSS colors are returned unchanged. */
export function shadeColor(color: string, factor: number): string {
  const match = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(color);
  if (match === null) return color;
  const rgb = match[1];
  const alpha = match[2];
  if (rgb === undefined) return color;
  const channels = [0, 2, 4].map((offset) => {
    const value = Number.parseInt(rgb.slice(offset, offset + 2), 16);
    return Math.max(0, Math.min(255, Math.round(value * factor))).toString(16).padStart(2, '0');
  });
  return `#${channels.join('')}${alpha ?? ''}`;
}
