import { describe, expect, it } from 'vitest';
import { M2SError } from '../../src/core/diagnostics.js';
import { SIMULATION_SCENARIOS, simulate, type SimulationResult } from '../../src/core/simulation.js';
import {
  BLOCK_PERMUTATION_VERSION,
  encodeStructure,
  type BlockPermutation,
  type StructureData,
} from '../../src/core/structure/index.js';
import type { Vec3 } from '../../src/core/types.js';

function expectCode(operation: () => unknown, code: string): void {
  try {
    operation();
    throw new Error(`Expected ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(M2SError);
    expect((error as M2SError).code).toBe(code);
  }
}

function block(name: string, states: BlockPermutation['states'] = {}): BlockPermutation {
  return { name, states, version: BLOCK_PERMUTATION_VERSION };
}

const STONE = block('minecraft:stone');
const AIR = block('minecraft:air');
const WATER = block('minecraft:water');
const LOG_X = block('minecraft:oak_log', { pillar_axis: 'x' });
const LOG_Y = block('minecraft:oak_log', { pillar_axis: 'y' });
const NORTH = block('minecraft:oak_sign', { 'minecraft:cardinal_direction': 'north' });

interface Entry {
  readonly position: readonly [number, number, number];
  readonly block: BlockPermutation;
  readonly layer?: 'primary' | 'secondary';
}

function structureBytes(size: Vec3, entries: readonly Entry[]): Uint8Array {
  const [sx, sy, sz] = size;
  const primary = new Int32Array(sx * sy * sz).fill(-1);
  const secondary = new Int32Array(sx * sy * sz).fill(-1);
  const palette: BlockPermutation[] = [];
  const indices = new Map<string, number>();
  for (const entry of entries) {
    const key = JSON.stringify([entry.block.name, Object.entries(entry.block.states).sort()]);
    let index = indices.get(key);
    if (index === undefined) {
      index = palette.length;
      palette.push(entry.block);
      indices.set(key, index);
    }
    const [x, y, z] = entry.position;
    const layerIndex = (x * sy + y) * sz + z;
    if (entry.layer === 'secondary') secondary[layerIndex] = index;
    else primary[layerIndex] = index;
  }
  const data: StructureData = {
    formatVersion: 1,
    size,
    primary,
    secondary,
    palette,
    entities: [],
    blockPositionData: {},
    worldOrigin: [0, 0, 0],
  };
  return encodeStructure(data);
}

function filled(size: Vec3, blockPermutation: BlockPermutation = STONE): Uint8Array {
  const [sx, sy, sz] = size;
  const entries: Entry[] = [];
  for (let x = 0; x < sx; x += 1) {
    for (let y = 0; y < sy; y += 1) {
      for (let z = 0; z < sz; z += 1) {
        entries.push({ position: [x, y, z], block: blockPermutation });
      }
    }
  }
  return structureBytes(size, entries);
}

function single(blockPermutation: BlockPermutation = STONE): Uint8Array {
  return structureBytes([1, 1, 1], [{ position: [0, 0, 0], block: blockPermutation }]);
}

function expectInvariantsHold(result: SimulationResult): void {
  for (const [name, held] of Object.entries(result.invariants)) {
    expect(held, `invariant ${name}`).toBe(true);
  }
}

describe('simulation scenarios', () => {
  it('exposes the documented scenario list', () => {
    expect([...SIMULATION_SCENARIOS]).toEqual([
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
    ]);
  });

  it('accepts a grounded cube on flat terrain with exact counts', () => {
    const result = simulate(filled([2, 2, 2]), { anchor: [0, 65, 0] });
    expect(result.accepted).toBe(true);
    expect(result.scenario).toBe('flat');
    expect(result.seed).toBe(0);
    expect(result.orientation).toBe(0);
    expect(result.anchor).toEqual([0, 65, 0]);
    expect(result.position).toEqual([0, 65, 0]);
    expect(result.size).toEqual([2, 2, 2]);
    expect(result.ground).toBe(64);
    expect(result.waterLevel).toBeNull();
    expect(result.counts).toEqual({
      blocks: 8,
      air: 0,
      contact: 4,
      buried: 0,
      carved: 0,
      overwritten: 0,
      collisions: 0,
      unsupported: 0,
      preserved: 0,
      submerged: 0,
      chunks: 1,
    });
    expect(result.warnings).toEqual([]);
    expectInvariantsHold(result);
  });

  it('rejects roots buried in terrain under the preserve policy', () => {
    const bytes = structureBytes([1, 2, 1], [
      { position: [0, 0, 0], block: STONE },
      { position: [0, 1, 0], block: STONE },
    ]);
    const result = simulate(bytes, { anchor: [0, 64, 0] });
    expect(result.accepted).toBe(false);
    expect(result.counts.blocks).toBe(2);
    expect(result.counts.buried).toBe(1);
    expect(result.counts.overwritten).toBeGreaterThanOrEqual(1);
    expect(result.counts.carved).toBe(1);
    expect(result.counts.contact).toBe(1);
    expect(result.counts.unsupported).toBe(0);
    expect(result.warnings).toEqual(['burial']);
    expectInvariantsHold(result);
  });

  it('treats explicit air inside terrain as carving and rejects it', () => {
    const buried = simulate(single(AIR), { anchor: [0, 64, 0] });
    expect(buried.accepted).toBe(false);
    expect(buried.counts.blocks).toBe(0);
    expect(buried.counts.air).toBe(1);
    expect(buried.counts.buried).toBe(0);
    expect(buried.counts.carved).toBe(1);
    expect(buried.warnings).toEqual(['carving', 'empty-structure']);

    const above = simulate(single(AIR), { anchor: [0, 70, 0] });
    expect(above.accepted).toBe(false);
    expect(above.counts.carved).toBe(0);
    expect(above.warnings).toEqual(['empty-structure']);
    expectInvariantsHold(buried);
    expectInvariantsHold(above);
  });

  it('rejects floating structures as unsupported', () => {
    const result = simulate(single(), { anchor: [0, 70, 0] });
    expect(result.accepted).toBe(false);
    expect(result.counts.blocks).toBe(1);
    expect(result.counts.contact).toBe(0);
    expect(result.counts.unsupported).toBe(1);
    expect(result.warnings).toEqual(['no-ground-contact', 'unsupported']);
    expectInvariantsHold(result);
  });

  it('evaluates hills consistently with the reported ground height', () => {
    const bytes = single();
    const first = simulate(bytes, { scenario: 'hills', seed: 7, anchor: [0, 73, 0] });
    const second = simulate(bytes, { scenario: 'hills', seed: 7, anchor: [0, 73, 0] });
    expect(second).toEqual(first);
    expect(first.ground).toBeGreaterThanOrEqual(64);
    expect(first.ground).toBeLessThanOrEqual(72);
    const grounded = first.ground === 72;
    expect(first.counts.contact).toBe(grounded ? 1 : 0);
    expect(first.counts.unsupported).toBe(grounded ? 0 : 1);
    expect(first.accepted).toBe(grounded);
    expectInvariantsHold(first);
  });

  it('evaluates slopes including negative coordinates', () => {
    const bytes = single();
    const atOrigin = simulate(bytes, { scenario: 'slopes', anchor: [0, 65, 0] });
    expect(atOrigin.ground).toBe(64);
    expect(atOrigin.accepted).toBe(true);

    const uphill = simulate(bytes, { scenario: 'slopes', anchor: [8, 65, 0] });
    expect(uphill.ground).toBe(66);
    expect(uphill.accepted).toBe(false);
    expect(uphill.counts.buried).toBe(1);

    const negative = simulate(bytes, { scenario: 'slopes', anchor: [-8, 63, 0] });
    expect(negative.ground).toBe(62);
    expect(negative.accepted).toBe(true);
    expect(negative.position).toEqual([-8, 63, 0]);

    const negativeFloating = simulate(bytes, { scenario: 'slopes', anchor: [-8, 65, 0] });
    expect(negativeFloating.accepted).toBe(false);
    expect(negativeFloating.counts.unsupported).toBe(1);
    expectInvariantsHold(uphill);
    expectInvariantsHold(negativeFloating);
  });

  it('evaluates cliffs with burial on the high side', () => {
    const bytes = structureBytes([2, 1, 1], [
      { position: [0, 0, 0], block: STONE },
      { position: [1, 0, 0], block: STONE },
    ]);
    const across = simulate(bytes, { scenario: 'cliffs', anchor: [-1, 65, 0] });
    expect(across.accepted).toBe(false);
    expect(across.counts.contact).toBe(1);
    expect(across.counts.buried).toBe(1);
    expect(across.warnings).toEqual(['burial']);

    const onTop = simulate(single(), { scenario: 'cliffs', anchor: [0, 73, 0] });
    expect(onTop.ground).toBe(72);
    expect(onTop.accepted).toBe(true);
    expectInvariantsHold(across);
  });

  it('evaluates rocky terrain with seeded boulder variation', () => {
    const bytes = single();
    const grounds = new Set<number>();
    for (let seed = 0; seed < 50; seed += 1) {
      const result = simulate(bytes, { scenario: 'rocky', seed, anchor: [0, 68, 0] });
      expect(result.ground).toBeGreaterThanOrEqual(64);
      expect(result.ground).toBeLessThanOrEqual(67);
      expect(result.accepted).toBe(result.ground === 67);
      expectInvariantsHold(result);
      grounds.add(result.ground);
    }
    expect(grounds.size).toBeGreaterThan(1);
  });

  it('evaluates shallow water with submerged but grounded placement', () => {
    const bytes = single();
    const seabed = simulate(bytes, { scenario: 'shallow-water', anchor: [0, 61, 0] });
    expect(seabed.ground).toBe(60);
    expect(seabed.waterLevel).toBe(62);
    expect(seabed.counts.submerged).toBe(1);
    expect(seabed.counts.contact).toBe(1);
    expect(seabed.counts.buried).toBe(0);
    expect(seabed.counts.unsupported).toBe(0);
    expect(seabed.accepted).toBe(true);
    expect(seabed.warnings).toEqual(['submerged']);

    const above = simulate(bytes, { scenario: 'shallow-water', anchor: [0, 63, 0] });
    expect(above.counts.submerged).toBe(0);
    expect(above.accepted).toBe(false);
    expect(above.counts.unsupported).toBe(1);
    expectInvariantsHold(seabed);
    expectInvariantsHold(above);
  });

  it('evaluates shorelines with land and water columns', () => {
    const bytes = single();
    const grounds = new Set<number>();
    for (let seed = 0; seed < 50; seed += 1) {
      const result = simulate(bytes, { scenario: 'shoreline', seed, anchor: [0, 64, 0] });
      expect(result.waterLevel).toBe(62);
      expect(result.ground === 63 || result.ground === 60).toBe(true);
      expect(result.accepted).toBe(result.ground === 63);
      expectInvariantsHold(result);
      grounds.add(result.ground);
    }
    expect(grounds).toEqual(new Set([60, 63]));
  });

  it('evaluates uneven terrain per column', () => {
    const bytes = single();
    const grounds = new Set<number>();
    for (let seed = 0; seed < 50; seed += 1) {
      const result = simulate(bytes, { scenario: 'uneven', seed, anchor: [0, 67, 0] });
      expect(result.ground).toBeGreaterThanOrEqual(62);
      expect(result.ground).toBeLessThanOrEqual(66);
      expect(result.accepted).toBe(result.ground === 66);
      expectInvariantsHold(result);
      grounds.add(result.ground);
    }
    expect(grounds.size).toBeGreaterThan(1);
  });

  it('detects collisions with preserved vegetation for some seeds', () => {
    const bytes = single();
    let collisions = 0;
    let accepted = 0;
    for (let seed = 0; seed < 200; seed += 1) {
      const result = simulate(bytes, { scenario: 'vegetation', seed, anchor: [0, 65, 0] });
      expectInvariantsHold(result);
      expect(result.counts.collisions).toBeLessThanOrEqual(result.counts.preserved);
      if (result.counts.collisions > 0) {
        collisions += 1;
        expect(result.accepted).toBe(false);
        expect(result.warnings).toContain('collision');
        expect(result.counts.preserved).toBeGreaterThan(0);
      } else if (result.accepted) {
        accepted += 1;
      }
    }
    expect(collisions).toBeGreaterThan(0);
    expect(accepted).toBeGreaterThan(0);
  });

  it('detects collisions with preserved structures for some seeds', () => {
    const bytes = single();
    let collisions = 0;
    let accepted = 0;
    for (let seed = 0; seed < 200; seed += 1) {
      const result = simulate(bytes, { scenario: 'structures', seed, anchor: [0, 65, 0] });
      expectInvariantsHold(result);
      if (result.counts.collisions > 0) {
        collisions += 1;
        expect(result.accepted).toBe(false);
        expect(result.warnings).toContain('collision');
      } else if (result.accepted) {
        accepted += 1;
      }
    }
    expect(collisions).toBeGreaterThan(0);
    expect(accepted).toBeGreaterThan(0);
  });
});

describe('simulation rotations', () => {
  it('rotates the reported size for all four orientations', () => {
    const bytes = structureBytes([2, 1, 3], [{ position: [0, 0, 0], block: STONE }]);
    const expected: Readonly<Record<number, Vec3>> = {
      0: [2, 1, 3],
      90: [3, 1, 2],
      180: [2, 1, 3],
      270: [3, 1, 2],
    };
    for (const orientation of [0, 90, 180, 270]) {
      const result = simulate(bytes, { orientation, anchor: [0, 65, 0] });
      expect(result.orientation).toBe(orientation);
      expect(result.size).toEqual(expected[orientation]);
      expectInvariantsHold(result);
    }
  });

  it('rotates block positions around the anchor', () => {
    const bytes = structureBytes([2, 1, 3], [{ position: [1, 0, 2], block: STONE }]);
    const expected: Readonly<Record<number, Vec3>> = {
      0: [11, 65, 12],
      90: [10, 65, 11],
      180: [10, 65, 10],
      270: [12, 65, 10],
    };
    for (const orientation of [0, 90, 180, 270]) {
      const result = simulate(bytes, { orientation, anchor: [10, 65, 10] });
      expect(result.position).toEqual(expected[orientation]);
      expect(result.accepted).toBe(true);
    }
  });

  it('rotates log pillar axis states, evidenced by the digest', () => {
    const bytes = single(LOG_X);
    const digests = [0, 90, 180, 270].map(
      (orientation) => simulate(bytes, { orientation, anchor: [0, 65, 0] }).digest,
    );
    expect(digests[0]).not.toBe(digests[1]);
    expect(digests[0]).not.toBe(digests[3]);
    expect(digests[0]).toBe(digests[2]);
  });

  it('rotates cardinal direction states through four distinct digests', () => {
    const bytes = single(NORTH);
    const digests = new Set(
      [0, 90, 180, 270].map((orientation) => simulate(bytes, { orientation, anchor: [0, 65, 0] }).digest),
    );
    expect(digests.size).toBe(4);
  });

  it('keeps a symmetric cube invariant under all four rotations', () => {
    const bytes = filled([2, 2, 2]);
    const results = [0, 90, 180, 270].map((orientation) =>
      simulate(bytes, { orientation, anchor: [0, 65, 0] }),
    );
    for (const result of results) {
      expect(result.accepted).toBe(true);
      expectInvariantsHold(result);
    }
    expect(new Set(results.map((result) => result.digest)).size).toBe(1);
  });
});

describe('simulation world handling', () => {
  it('counts chunk crossings at positive coordinates', () => {
    const result = simulate(filled([4, 1, 4]), { anchor: [14, 65, 14] });
    expect(result.accepted).toBe(true);
    expect(result.counts.chunks).toBe(4);
    expect(result.position).toEqual([14, 65, 14]);
  });

  it('counts chunk crossings at negative coordinates', () => {
    const result = simulate(filled([4, 1, 4]), { anchor: [-2, 65, -2] });
    expect(result.accepted).toBe(true);
    expect(result.counts.chunks).toBe(4);
    expect(result.position).toEqual([-2, 65, -2]);
  });

  it('supports negative anchor coordinates on flat terrain', () => {
    const result = simulate(single(), { anchor: [-5, 65, -5] });
    expect(result.accepted).toBe(true);
    expect(result.position).toEqual([-5, 65, -5]);
    expect(result.ground).toBe(64);
  });

  it('places secondary-layer-only blocks and prefers the primary layer', () => {
    const secondaryOnly = structureBytes([1, 1, 1], [
      { position: [0, 0, 0], block: STONE, layer: 'secondary' },
    ]);
    const placed = simulate(secondaryOnly, { anchor: [0, 65, 0] });
    expect(placed.accepted).toBe(true);
    expect(placed.counts.blocks).toBe(1);

    const both = structureBytes([1, 1, 1], [
      { position: [0, 0, 0], block: STONE },
      { position: [0, 0, 0], block: WATER, layer: 'secondary' },
    ]);
    const primaryWins = simulate(both, { anchor: [0, 65, 0] });
    const primaryOnly = simulate(single(), { anchor: [0, 65, 0] });
    expect(primaryWins.counts.blocks).toBe(1);
    expect(primaryWins.digest).toBe(primaryOnly.digest);
  });

  it('rejects out-of-bounds anchor heights without throwing', () => {
    const result = simulate(single(), { anchor: [0, 400, 0] });
    expect(result.accepted).toBe(false);
    expect(result.warnings).toContain('out-of-bounds');
    expectInvariantsHold(result);
  });
});

describe('simulation validation', () => {
  it('rejects unknown scenarios', () => {
    expectCode(() => simulate(single(), { scenario: 'mars' }), 'SIMULATION_SCENARIO_UNKNOWN');
  });

  it('rejects invalid orientations', () => {
    for (const orientation of [45, -90, 360, 0.5]) {
      expectCode(() => simulate(single(), { orientation }), 'SIMULATION_ORIENTATION_INVALID');
    }
  });

  it('rejects invalid seeds', () => {
    for (const seed of [1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expectCode(() => simulate(single(), { seed }), 'SIMULATION_SEED_INVALID');
    }
  });

  it('rejects invalid anchors', () => {
    expectCode(() => simulate(single(), { anchor:[1e20,65,0] }), 'SIMULATION_ANCHOR_INVALID');
    expectCode(() => simulate(single(), { anchor: [0.5, 65, 0] }), 'SIMULATION_ANCHOR_INVALID');
    expectCode(
      () => simulate(single(), { anchor: [0, 65] as unknown as readonly [number, number, number] }),
      'SIMULATION_ANCHOR_INVALID',
    );
  });

  it('rejects invalid structure bytes with a stable error', () => {
    try {
      simulate(new Uint8Array([255, 0, 0, 0]));
      throw new Error('Expected M2SError');
    } catch (error) {
      expect(error).toBeInstanceOf(M2SError);
      expect(typeof (error as M2SError).code).toBe('string');
      expect((error as M2SError).code.length).toBeGreaterThan(0);
    }
  });

  it('enforces the simulation volume budget before evaluation', () => {
    const tooLarge = encodeStructure({
      formatVersion: 1,
      size: [64, 200, 64],
      primary: new Int32Array(64 * 200 * 64).fill(-1),
      secondary: new Int32Array(64 * 200 * 64).fill(-1),
      palette: [STONE],
      entities: [],
      blockPositionData: {},
      worldOrigin: [0, 0, 0],
    });
    expectCode(() => simulate(tooLarge), 'LIMIT_SIMULATION_VOLUME');

    const within = encodeStructure({
      formatVersion: 1,
      size: [64, 180, 64],
      primary: new Int32Array(64 * 180 * 64).fill(-1),
      secondary: new Int32Array(64 * 180 * 64).fill(-1),
      palette: [STONE],
      entities: [],
      blockPositionData: {},
      worldOrigin: [0, 0, 0],
    });
    const result = simulate(within);
    expect(result.accepted).toBe(false);
    expect(result.counts.blocks).toBe(0);
    expect(result.warnings).toEqual(['empty-structure']);
  });
});

describe('simulation determinism and JSON invariants', () => {
  it('returns JSON-serializable results with stable key order', () => {
    const result = simulate(filled([2, 2, 2]), { anchor: [0, 65, 0] });
    const roundTripped: unknown = JSON.parse(JSON.stringify(result));
    expect(roundTripped).toEqual(result);
    expect(JSON.stringify(result)).toContain('"accepted":true');
  });

  it('stays deterministic and invariant across at least 100 seeded attempts', () => {
    const bytes = structureBytes([3, 2, 3], [
      ...Array.from({ length: 9 }, (_, index) => ({
        position: [index % 3, 0, Math.floor(index / 3)] as readonly [number, number, number],
        block: STONE,
      })),
      { position: [1, 1, 1], block: LOG_Y },
    ]);
    let attempts = 0;
    let acceptedCount = 0;
    let rejectedCount = 0;
    for (const scenario of SIMULATION_SCENARIOS) {
      for (const orientation of [0, 90, 180, 270]) {
        for (let seed = 0; seed < 10; seed += 1) {
          const options = { scenario, orientation, seed, anchor: [0, 65, 0] as const };
          const result = simulate(bytes, options);
          const repeated = simulate(bytes, options);
          attempts += 1;
          if (result.accepted) acceptedCount += 1;
          else rejectedCount += 1;

          expect(repeated).toEqual(result);
          expect(typeof result.accepted).toBe('boolean');
          expect(result.scenario).toBe(scenario);
          expect(result.orientation).toBe(orientation);
          expect(result.seed).toBe(seed);
          expect(result.anchor).toEqual([0, 65, 0]);
          expect(JSON.parse(JSON.stringify(result))).toEqual(result);
          expectInvariantsHold(result);

          for (const value of Object.values(result.counts)) {
            expect(Number.isInteger(value)).toBe(true);
            expect(value).toBeGreaterThanOrEqual(0);
          }
          const sorted = [...result.warnings].sort();
          expect(result.warnings).toEqual(sorted);
          expect(new Set(result.warnings).size).toBe(result.warnings.length);
        }
      }
    }
    expect(attempts).toBeGreaterThanOrEqual(100);
    expect(acceptedCount + rejectedCount).toBe(attempts);
    expect(acceptedCount).toBeGreaterThan(0);
    expect(rejectedCount).toBeGreaterThan(0);
  });
});
