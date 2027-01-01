import { M2SError } from './diagnostics.js';
import { LIMITS } from './limits.js';
import { decodeStructure, type BlockStateValue, type StructureData } from './structure/index.js';
import { compareStrings, type Vec3 } from './types.js';

/**
 * Offline deterministic placement simulator.
 *
 * Evaluates a version 1 `.mcstructure` binary against a bounded, seeded voxel
 * terrain model. This is a planning aid, not a Minecraft runtime equivalent:
 * terrain is a pure heightmap function, support uses six-face adjacency, and no
 * game mechanics (gravity, ticking, random ticks) are emulated. See
 * docs/SIMULATION.md for the full contract.
 */

export const SIMULATION_SCENARIOS = [
  'flat',
  'hills',
  'slopes',
  'cliffs',
  'rocky',
  'shallow-water',
  'shoreline',
  'uneven',
  'vegetation',
  'structures',
] as const;

export type SimulationScenario = (typeof SIMULATION_SCENARIOS)[number];

export interface SimulationOptions {
  readonly scenario?: string;
  readonly seed?: number;
  readonly orientation?: number;
  readonly anchor?: readonly [number, number, number];
}

export interface SimulationCounts {
  /** Solid (non-air) structure positions placed in the world. */
  readonly blocks: number;
  /** Explicit `minecraft:air` positions placed in the world. */
  readonly air: number;
  /** Solid blocks resting directly on the terrain surface (y = ground + 1). */
  readonly contact: number;
  /** Solid blocks inside terrain (y <= ground); preserve-policy violations. */
  readonly buried: number;
  /** Terrain positions targeted by solid or explicit-air blocks (y <= ground). */
  readonly carved: number;
  /** Distinct terrain, fluid or existing prop positions touched by writes. */
  readonly overwritten: number;
  /** Writes occupying preserved world blocks (vegetation/structures). */
  readonly collisions: number;
  /** Solid blocks in components with no terrain or preserved-block support. */
  readonly unsupported: number;
  /** Preserved world blocks generated inside the simulated region. */
  readonly preserved: number;
  /** Solid blocks inside water (ground < y <= waterLevel). */
  readonly submerged: number;
  /** Distinct 16x16 chunks touched by solid blocks. */
  readonly chunks: number;
}

export interface SimulationInvariants {
  readonly carvedIncludesBurial: boolean;
  readonly contactExcludesBurial: boolean;
  readonly collisionsWithinPreserved: boolean;
  readonly unsupportedWithinBlocks: boolean;
  readonly acceptedMatchesCounts: boolean;
  readonly positionMatchesBlocks: boolean;
  readonly digestStable: boolean;
}

export interface SimulationResult {
  readonly accepted: boolean;
  readonly scenario: SimulationScenario;
  readonly seed: number;
  readonly orientation: number;
  readonly anchor: Vec3;
  /** World position of the placed solid blocks' minimum corner (anchor if empty). */
  readonly position: Vec3;
  /** Structure size after rotation. */
  readonly size: Vec3;
  /** Terrain height (topmost solid y) at the anchor column. */
  readonly ground: number;
  readonly waterLevel: number | null;
  /** Stable FNV-1a digest of sorted placed positions, names, and states. */
  readonly digest: string;
  readonly counts: SimulationCounts;
  readonly warnings: readonly string[];
  readonly invariants: SimulationInvariants;
}

const GROUND_LEVEL = 64;
const SEA_LEVEL = 62;
const WORLD_MIN_Y = -64;
const WORLD_MAX_Y = 320;
const REGION_MARGIN = 2;
const HEIGHT_MARGIN = 40;
const CHUNK_SIZE = 16;
const AIR_BLOCK = 'minecraft:air';
const CARDINAL_DIRECTION_STATE = 'minecraft:cardinal_direction';

const NEIGHBORS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

const CARDINAL_ROTATIONS: Readonly<Record<number, Readonly<Record<string, string>>>> = {
  90: { north: 'east', east: 'south', south: 'west', west: 'north' },
  180: { north: 'south', south: 'north', east: 'west', west: 'east' },
  270: { north: 'west', west: 'south', south: 'east', east: 'north' },
};

interface Terrain {
  readonly height: (x: number, z: number) => number;
  readonly waterLevel: number | null;
}

interface PlacedBlock {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly name: string;
  readonly states: Readonly<Record<string, BlockStateValue>>;
  readonly air: boolean;
}

interface PreservedBlock {
  readonly name: string;
}

interface Region {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

function isScenario(value: string): value is SimulationScenario {
  return SIMULATION_SCENARIOS.some((scenario) => scenario === value);
}

function parseScenario(value: string | undefined): SimulationScenario {
  if (value === undefined) return 'flat';
  if (!isScenario(value)) {
    throw new M2SError('SIMULATION_SCENARIO_UNKNOWN', `Unknown simulation scenario: ${value}`);
  }
  return value;
}

function parseSeed(value: number | undefined): number {
  if (value === undefined) return 0;
  if (!Number.isSafeInteger(value)) {
    throw new M2SError('SIMULATION_SEED_INVALID', 'Simulation seed must be a safe integer');
  }
  return value;
}

function parseOrientation(value: number | undefined): number {
  if (value === undefined) return 0;
  if (value !== 0 && value !== 90 && value !== 180 && value !== 270) {
    throw new M2SError('SIMULATION_ORIENTATION_INVALID', 'Orientation must be one of 0, 90, 180, 270');
  }
  return value;
}

function parseAnchor(value: readonly number[] | undefined): Vec3 {
  if (value === undefined) return [0, 0, 0];
  const x = value[0];
  const y = value[1];
  const z = value[2];
  if (
    !Array.isArray(value) || value.length !== 3 ||
    [x,y,z].some(n => n !== undefined && Math.abs(n) > 2_147_483_647) ||
    x === undefined ||
    y === undefined ||
    z === undefined ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    !Number.isInteger(z)
  ) {
    throw new M2SError('SIMULATION_ANCHOR_INVALID', 'Anchor must contain exactly three integers');
  }
  return [x, y, z];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Deterministic integer hash mixing; returns a value in [0, 1). */
function hash2(seed: number, x: number, z: number): number {
  let hash = (seed | 0) ^ Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967296;
}

/** One discrete stepped mound within the test fixture. */
function hillHeight(seed: number, x: number, z: number): number {
  const centerX = Math.floor(hash2(seed, 1, 0) * 17) - 8;
  const centerZ = Math.floor(hash2(seed, 0, 1) * 17) - 8;
  const distance = Math.abs(x - centerX) + Math.abs(z - centerZ);
  return GROUND_LEVEL + Math.max(0, 8 - Math.floor(distance / 2));
}

function rockyHeight(seed: number, x: number, z: number): number {
  if (hash2(seed, x, z) >= 0.25) return GROUND_LEVEL;
  return GROUND_LEVEL + 1 + Math.floor(hash2(seed ^ 0x9e3779b9, x, z) * 3);
}

function terrainFor(scenario: SimulationScenario, seed: number): Terrain {
  switch (scenario) {
    case 'flat':
      return { height: () => GROUND_LEVEL, waterLevel: null };
    case 'hills':
      return {
        height: (x, z) => hillHeight(seed, x, z),
        waterLevel: null,
      };
    case 'slopes':
      return {
        height: (x) => GROUND_LEVEL + clamp(Math.floor(x / 4), -16, 16),
        waterLevel: null,
      };
    case 'cliffs':
      return { height: (x) => (x >= 0 ? GROUND_LEVEL + 8 : GROUND_LEVEL), waterLevel: null };
    case 'rocky':
      return { height: (x, z) => rockyHeight(seed, x, z), waterLevel: null };
    case 'shallow-water':
      return { height: () => SEA_LEVEL - 2, waterLevel: SEA_LEVEL };
    case 'shoreline': {
      const shoreX = -16 + Math.floor(hash2(seed ^ 0x51ed270b, 0, 0) * 33);
      return {
        height: (x) => (x < shoreX ? SEA_LEVEL + 1 : SEA_LEVEL - 2),
        waterLevel: SEA_LEVEL,
      };
    }
    case 'uneven':
      return {
        height: (x, z) => GROUND_LEVEL - 2 + Math.floor(hash2(seed, x, z) * 5),
        waterLevel: null,
      };
    case 'vegetation':
      return { height: () => GROUND_LEVEL, waterLevel: null };
    case 'structures':
      return { height: () => GROUND_LEVEL, waterLevel: null };
  }
}

function rotateXZ(
  x: number,
  z: number,
  sizeX: number,
  sizeZ: number,
  orientation: number,
): readonly [number, number] {
  switch (orientation) {
    case 90:
      return [sizeZ - 1 - z, x];
    case 180:
      return [sizeX - 1 - x, sizeZ - 1 - z];
    case 270:
      return [z, sizeX - 1 - x];
    default:
      return [x, z];
  }
}

function rotatedSize(size: Vec3, orientation: number): Vec3 {
  const [sizeX, sizeY, sizeZ] = size;
  return orientation === 90 || orientation === 270 ? [sizeZ, sizeY, sizeX] : [sizeX, sizeY, sizeZ];
}

function rotateStates(
  states: Readonly<Record<string, BlockStateValue>>,
  orientation: number,
): Readonly<Record<string, BlockStateValue>> {
  if (orientation === 0) return states;
  const rotated: Record<string, BlockStateValue> = {};
  for (const [key, value] of Object.entries(states)) {
    if (key === 'pillar_axis' && typeof value === 'string' && orientation !== 180) {
      rotated[key] = value === 'x' ? 'z' : value === 'z' ? 'x' : value;
    } else if (key === CARDINAL_DIRECTION_STATE && typeof value === 'string') {
      const mapping = CARDINAL_ROTATIONS[orientation];
      const next = mapping === undefined ? undefined : mapping[value];
      rotated[key] = next ?? value;
    } else {
      rotated[key] = value;
    }
  }
  return rotated;
}

function positionKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

function placeBlocks(
  structure: StructureData,
  orientation: number,
  anchor: Vec3,
): Map<string, PlacedBlock> {
  const [sizeX, sizeY, sizeZ] = structure.size;
  const [anchorX, anchorY, anchorZ] = anchor;
  const placed = new Map<string, PlacedBlock>();
  const layers: readonly Int32Array[] = [structure.primary, structure.secondary];
  for (let x = 0; x < sizeX; x += 1) {
    for (let y = 0; y < sizeY; y += 1) {
      for (let z = 0; z < sizeZ; z += 1) {
        const index = (x * sizeY + y) * sizeZ + z;
        for (const layer of layers) {
          const paletteIndex = layer[index];
          if (paletteIndex === undefined || paletteIndex < 0) continue;
          const permutation = structure.palette[paletteIndex];
          if (permutation === undefined) {
            throw new M2SError('INTERNAL_ERROR', 'Palette entry is missing during placement');
          }
          const [rotatedX, rotatedZ] = rotateXZ(x, z, sizeX, sizeZ, orientation);
          const worldX = anchorX + rotatedX;
          const worldY = anchorY + y;
          const worldZ = anchorZ + rotatedZ;
          const key = positionKey(worldX, worldY, worldZ);
          if (placed.has(key)) continue;
          if (placed.size >= LIMITS.maxSimulationWritten) throw new M2SError("LIMIT_SIMULATION_WRITTEN","Simulation exceeds 131,072 written positions");
          placed.set(key, {
            x: worldX,
            y: worldY,
            z: worldZ,
            name: permutation.name,
            states: rotateStates(permutation.states, orientation),
            air: permutation.name === AIR_BLOCK,
          });
        }
      }
    }
  }
  return placed;
}

function regionFor(anchor: Vec3, size: Vec3): Region {
  const [anchorX, , anchorZ] = anchor;
  const [sizeX, , sizeZ] = size;
  return {
    minX: anchorX - REGION_MARGIN,
    maxX: anchorX + sizeX - 1 + REGION_MARGIN,
    minZ: anchorZ - REGION_MARGIN,
    maxZ: anchorZ + sizeZ - 1 + REGION_MARGIN,
  };
}

function checkBudget(size: Vec3): void {
  const [sizeX, sizeY, sizeZ] = size;
  const columns = (sizeX + REGION_MARGIN * 2) * (sizeZ + REGION_MARGIN * 2);
  const budget = columns * (sizeY + HEIGHT_MARGIN);
  if (!Number.isSafeInteger(budget) || budget > LIMITS.maxSimulationVolume) {
    throw new M2SError(
      'LIMIT_SIMULATION_VOLUME',
      `Simulation budget ${budget} exceeds the configured limit ${LIMITS.maxSimulationVolume}`,
    );
  }
}

function addPreserved(
  preserved: Map<string, PreservedBlock>,
  x: number,
  y: number,
  z: number,
  block: PreservedBlock,
): void {
  const key = positionKey(x, y, z);
  if (!preserved.has(key)) preserved.set(key, block);
}

function generatePreserved(
  scenario: SimulationScenario,
  seed: number,
  anchor: Vec3,
  region: Region,
): Map<string, PreservedBlock> {
  const preserved = new Map<string, PreservedBlock>();
  if (scenario === 'vegetation') {
    const trunk: PreservedBlock = { name: 'minecraft:oak_log' };
    const leaves: PreservedBlock = { name: 'minecraft:leaves' };
    for (let x = region.minX; x <= region.maxX; x += 1) {
      for (let z = region.minZ; z <= region.maxZ; z += 1) {
        if (hash2(seed ^ 0x85ebca6b, x, z) >= 0.08) continue;
        addPreserved(preserved, x, GROUND_LEVEL + 1, z, trunk);
        addPreserved(preserved, x, GROUND_LEVEL + 2, z, trunk);
        addPreserved(preserved, x, GROUND_LEVEL + 3, z, leaves);
        addPreserved(preserved, x + 1, GROUND_LEVEL + 2, z, leaves);
        addPreserved(preserved, x - 1, GROUND_LEVEL + 2, z, leaves);
        addPreserved(preserved, x, GROUND_LEVEL + 2, z + 1, leaves);
        addPreserved(preserved, x, GROUND_LEVEL + 2, z - 1, leaves);
      }
    }
  } else if (scenario === 'structures') {
    const [anchorX, , anchorZ] = anchor;
    const originX = anchorX + Math.floor(hash2(seed ^ 0x27d4eb2d, 1, 0) * 5) - 2;
    const originZ = anchorZ + Math.floor(hash2(seed ^ 0x165667b1, 0, 1) * 5) - 2;
    for (let dx = 0; dx < 3; dx += 1) {
      for (let dz = 0; dz < 3; dz += 1) {
        const perimeter = dx === 0 || dx === 2 || dz === 0 || dz === 2;
        if (perimeter) {
          addPreserved(preserved, originX + dx, GROUND_LEVEL + 1, originZ + dz, {
            name: 'minecraft:cobblestone',
          });
          addPreserved(preserved, originX + dx, GROUND_LEVEL + 2, originZ + dz, {
            name: 'minecraft:cobblestone',
          });
        }
        addPreserved(preserved, originX + dx, GROUND_LEVEL + 3, originZ + dz, {
          name: 'minecraft:oak_planks',
        });
      }
    }
  }
  return preserved;
}

function touchesSupport(
  block: PlacedBlock,
  terrain: Terrain,
  preserved: ReadonlyMap<string, PreservedBlock>,
): boolean {
  for (const [dx, dy, dz] of NEIGHBORS) {
    const neighborX = block.x + dx;
    const neighborY = block.y + dy;
    const neighborZ = block.z + dz;
    if (neighborY <= terrain.height(neighborX, neighborZ)) return true;
    if (preserved.has(positionKey(neighborX, neighborY, neighborZ))) return true;
  }
  return false;
}

function countUnsupported(
  solid: ReadonlyMap<string, PlacedBlock>,
  terrain: Terrain,
  preserved: ReadonlyMap<string, PreservedBlock>,
): number {
  const visited = new Set<string>();
  let unsupported = 0;
  for (const startKey of solid.keys()) {
    if (visited.has(startKey)) continue;
    const queue: string[] = [startKey];
    visited.add(startKey);
    let grounded = false;
    let componentSize = 0;
    for (let index = 0; index < queue.length; index += 1) {
      const key = queue[index];
      if (key === undefined) continue;
      const block = solid.get(key);
      if (block === undefined) continue;
      componentSize += 1;
      if (!grounded && touchesSupport(block, terrain, preserved)) grounded = true;
      for (const [dx, dy, dz] of NEIGHBORS) {
        const neighborKey = positionKey(block.x + dx, block.y + dy, block.z + dz);
        if (solid.has(neighborKey) && !visited.has(neighborKey)) {
          visited.add(neighborKey);
          queue.push(neighborKey);
        }
      }
    }
    if (!grounded) unsupported += componentSize;
  }
  return unsupported;
}

interface Evaluation {
  readonly counts: SimulationCounts;
  readonly warnings: readonly string[];
  readonly accepted: boolean;
  readonly position: Vec3;
  readonly inBounds: boolean;
  readonly solid: ReadonlyMap<string, PlacedBlock>;
}

function evaluate(
  placed: ReadonlyMap<string, PlacedBlock>,
  terrain: Terrain,
  preserved: ReadonlyMap<string, PreservedBlock>,
  anchor: Vec3,
): Evaluation {
  let blocks = 0;
  let air = 0;
  let contact = 0;
  let buried = 0;
  let carved = 0;
  let overwritten = 0;
  let collisions = 0;
  let submerged = 0;
  let inBounds = anchor[1] >= WORLD_MIN_Y && anchor[1] < WORLD_MAX_Y;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  const solid = new Map<string, PlacedBlock>();
  const chunks = new Set<string>();

  for (const [key, block] of placed) {
    const ground = terrain.height(block.x, block.z);
    const inTerrain = block.y <= ground;
    const collision = preserved.has(key);
    if (collision) collisions += 1;
    if (inTerrain || collision || (terrain.waterLevel !== null && block.y <= terrain.waterLevel)) overwritten += 1;
    if (block.air) {
      air += 1;
      if (inTerrain) carved += 1;
      continue;
    }
    blocks += 1;
    solid.set(key, block);
    if (block.y < WORLD_MIN_Y || block.y >= WORLD_MAX_Y) inBounds = false;
    if (inTerrain) {
      buried += 1;
      carved += 1;
    } else if (block.y === ground + 1) {
      contact += 1;
    }
    const waterLevel = terrain.waterLevel;
    if (waterLevel !== null && block.y > ground && block.y <= waterLevel) submerged += 1;

    chunks.add(
      `${Math.floor(block.x / CHUNK_SIZE)},${Math.floor(block.z / CHUNK_SIZE)}`,
    );
    if (block.x < minX) minX = block.x;
    if (block.y < minY) minY = block.y;
    if (block.z < minZ) minZ = block.z;
  }

  const unsupported = countUnsupported(solid, terrain, preserved);
  const position: Vec3 =
    blocks === 0 ? [anchor[0], anchor[1], anchor[2]] : [minX, minY, minZ];
  const counts: SimulationCounts = {
    blocks,
    air,
    contact,
    buried,
    carved,
    overwritten,
    collisions,
    unsupported,
    preserved: preserved.size,
    submerged,
    chunks: chunks.size,
  };
  const accepted =
    blocks > 0 && carved === 0 && collisions === 0 && unsupported === 0 && inBounds;
  const warnings: string[] = [];
  if (blocks === 0) warnings.push('empty-structure');
  if (buried > 0) warnings.push('burial');
  if (carved > buried) warnings.push('carving');
  if (collisions > 0) warnings.push('collision');
  if (unsupported > 0) warnings.push('unsupported');
  if (submerged > 0) warnings.push('submerged');
  if (blocks > 0 && contact === 0) warnings.push('no-ground-contact');
  if (!inBounds) warnings.push('out-of-bounds');
  warnings.sort(compareStrings);
  return { counts, warnings, accepted, position, inBounds, solid };
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function digestPlacements(placed: ReadonlyMap<string, PlacedBlock>): string {
  const lines: string[] = [];
  for (const block of placed.values()) {
    const states = Object.entries(block.states)
      .sort(([left], [right]) => compareStrings(left, right))
      .map(([key, value]) => `${key}=${String(value)}`)
      .join(',');
    lines.push(`${block.x},${block.y},${block.z}|${block.name}|${states}`);
  }
  lines.sort(compareStrings);
  return fnv1a(lines.join('\n'));
}

function vec3Equals(left: Vec3, right: Vec3): boolean {
  return left[0] === right[0] && left[1] === right[1] && left[2] === right[2];
}

function recomputePosition(solid: ReadonlyMap<string, PlacedBlock>, anchor: Vec3): Vec3 {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let found = false;
  for (const block of solid.values()) {
    found = true;
    if (block.x < minX) minX = block.x;
    if (block.y < minY) minY = block.y;
    if (block.z < minZ) minZ = block.z;
  }
  return found ? [minX, minY, minZ] : [anchor[0], anchor[1], anchor[2]];
}

export function simulate(bytes: Uint8Array, options: SimulationOptions = {}): SimulationResult {
  const structure = decodeStructure(bytes);
  const scenario = parseScenario(options.scenario);
  const seed = parseSeed(options.seed);
  const orientation = parseOrientation(options.orientation);
  const anchor = parseAnchor(options.anchor);

  const size = rotatedSize(structure.size, orientation);
  checkBudget(size);

  const terrain = terrainFor(scenario, seed);
  const placed = placeBlocks(structure, orientation, anchor);
  const preserved = generatePreserved(scenario, seed, anchor, regionFor(anchor, size));
  const evaluation = evaluate(placed, terrain, preserved, anchor);
  const digest = digestPlacements(placed);
  const { counts } = evaluation;

  const invariants: SimulationInvariants = {
    carvedIncludesBurial: counts.carved >= counts.buried,
    contactExcludesBurial: counts.contact + counts.buried <= counts.blocks,
    collisionsWithinPreserved: counts.collisions <= counts.preserved,
    unsupportedWithinBlocks: counts.unsupported <= counts.blocks,
    acceptedMatchesCounts:
      evaluation.accepted ===
      (counts.blocks > 0 &&
        counts.carved === 0 &&
        counts.collisions === 0 &&
        counts.unsupported === 0 &&
        evaluation.inBounds),
    positionMatchesBlocks: vec3Equals(
      evaluation.position,
      recomputePosition(evaluation.solid, anchor),
    ),
    digestStable: digest === digestPlacements(placed),
  };

  return {
    accepted: evaluation.accepted,
    scenario,
    seed,
    orientation,
    anchor,
    position: evaluation.position,
    size,
    ground: terrain.height(anchor[0], anchor[2]),
    waterLevel: terrain.waterLevel,
    digest,
    counts,
    warnings: evaluation.warnings,
    invariants,
  };
}
