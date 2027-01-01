# Offline Deterministic Placement Simulation

`src/core/simulation.ts` evaluates a version 1 `.mcstructure` binary against a bounded,
seeded voxel terrain model and reports whether the placement satisfies documented
constraints. It is a planning aid for behavior-pack placement rules, **not** a Minecraft
runtime equivalent: terrain is a pure heightmap function, support uses six-face
adjacency, and no game mechanics (gravity, ticking, random ticks, block physics) are
emulated.

## API

```ts
simulate(
  bytes: Uint8Array,
  options: {
    scenario?: string;                  // default 'flat'
    seed?: number;                      // default 0, must be a safe integer
    orientation?: number;               // default 0; one of 0, 90, 180, 270
    anchor?: readonly [number, number, number]; // default [0, 0, 0]; three integers within ±2^31−1
  },
): SimulationResult
```

`bytes` is decoded with the strict structure reader; malformed input throws the same
stable `M2SError` codes as `decodeStructure`. Invalid options throw
`SIMULATION_SCENARIO_UNKNOWN`, `SIMULATION_SEED_INVALID`,
`SIMULATION_ORIENTATION_INVALID`, or `SIMULATION_ANCHOR_INVALID`. The result is a plain
JSON-serializable object; `JSON.parse(JSON.stringify(result))` round-trips exactly.

## Result shape

| Field | Meaning |
| --- | --- |
| `accepted` | Boolean placement decision (rule below). |
| `scenario`, `seed`, `orientation`, `anchor` | Resolved options echo. |
| `position` | World minimum corner of placed solid blocks (`anchor` when empty). |
| `size` | Structure dimensions after rotation. |
| `ground` | Terrain height (topmost solid `y`) at the anchor column. |
| `waterLevel` | Water surface `y`, or `null` for dry scenarios. |
| `digest` | FNV-1a hex digest over sorted `x,y,z\|name\|state=value` lines of every placed position (solid and explicit air). Evidence for determinism and state rotation. |
| `counts` | See below. |
| `warnings` | Sorted unique warning codes. |
| `invariants` | Self-consistency checks, recomputed independently; all must hold. |

### Counts

| Count | Meaning |
| --- | --- |
| `blocks` | Solid (non-air) structure positions placed. |
| `air` | Explicit `minecraft:air` positions placed. |
| `contact` | Solid blocks resting on the terrain surface (`y = ground + 1`). |
| `buried` | Solid blocks inside terrain (`y <= ground`). |
| `carved` | Terrain positions targeted by solid or explicit-air blocks (`y <= ground`); what carve mode would remove. `carved >= buried`. |
| `overwritten` | Distinct targeted terrain, fluid or existing prop positions, including proposed writes on rejected attempts. |
| `collisions` | Writes occupying preserved world blocks. |
| `unsupported` | Solid blocks in six-face-connected components with no support. |
| `preserved` | Preserved world blocks generated in the simulated region. |
| `submerged` | Solid blocks inside water (`ground < y <= waterLevel`). |
| `chunks` | Distinct 16×16 chunks touched by solid blocks (chunk = `floor(coord / 16)`, correct for negative coordinates). |

The primary layer wins when both layers set a position; secondary-only positions are
placed as their secondary block.

## Scenarios

Terrain height is the topmost solid `y` of a column; the surface is `ground + 1`.
Default ground level is 64, sea level 62. All variation derives from a local integer
hash of `(seed, x, z)` — no global randomness, wall clock, or network.

| Scenario | Height rule | Water |
| --- | --- | --- |
| `flat` | 64 everywhere | none |
| `hills` | Single seeded stepped mound with Manhattan distance tiers, 64..72 | none |
| `slopes` | 64 + clamp(floor(x / 4), −16, 16) — a ramp along +x | none |
| `cliffs` | 72 for x ≥ 0, else 64 — a cliff face at x = 0 | none |
| `rocky` | 64, or 65..67 boulders on ~25% of columns (seeded hash) | none |
| `shallow-water` | 60 everywhere | 62 (2 deep) |
| `shoreline` | 63 (land) for x < shoreX, else 60; shoreX ∈ −16..16 from seed | 62 |
| `uneven` | 62 + floor(hash × 5) → 62..66 per column | none |
| `vegetation` | 64, plus preserved seeded trees (trunk y 65–66, leaves y 66–67) on ~8% of region columns | none |
| `structures` | 64, plus a preserved seeded 3×3 cobblestone hut with plank roof near the anchor | none |

Preserved blocks (vegetation, structures) are existing world blocks the placement must
not overwrite; they also count as support when adjacent.

## Rotations

`orientation` rotates clockwise around the Y axis viewed from above. Local `(x, z)` maps
within the rotated bounding box: 90° `(x, z) → (sizeZ − 1 − z, x)`, 180°
`(x, z) → (sizeX − 1 − x, sizeZ − 1 − z)`, 270° `(x, z) → (z, sizeX − 1 − x)`; sizes swap
X/Z for 90°/270°. Block states rotate with the geometry: `pillar_axis` swaps `x` ↔ `z`
for 90°/270° (log states), and `minecraft:cardinal_direction` cycles
north → east → south → west. All other states pass through unchanged. The `digest`
field makes state rotation observable in tests.

## Constraints and acceptance

Support: a solid block is supported when any six-face neighbor is solid terrain
(`neighborY <= height(neighborX, neighborZ)` — includes resting on the surface and
cliff-side attachment) or a preserved block. Components are flood-filled over placed
solid blocks; members of unsupported components are counted in `unsupported`.

The simulator always applies the **preserve** policy (there is no carve opt-in):

```
accepted = blocks > 0
        && carved === 0        // no terrain modification (burial or explicit-air carving)
        && collisions === 0    // preserved world blocks untouched
        && unsupported === 0   // every component grounded
        && inBounds            // anchor.y and all solid block y within [-64, 320)
```

Warning codes (sorted, unique): `empty-structure`, `burial`, `carving` (explicit air
inside terrain), `collision`, `unsupported`, `submerged`, `no-ground-contact`,
`out-of-bounds`. Warnings are informational except as reflected in the counts above;
`submerged` and `no-ground-contact` do not by themselves reject.

## Invariants

Every result carries self-checks recomputed from independent code paths:
`carvedIncludesBurial`, `contactExcludesBurial`, `collisionsWithinPreserved`,
`unsupportedWithinBlocks`, `acceptedMatchesCounts`, `positionMatchesBlocks`,
`digestStable`. The unit suite asserts all hold across 400 seeded attempts
(10 scenarios × 4 orientations × 10 seeds), alongside JSON round-trip and repeat-call
determinism.

## Limits

The simulated region is the rotated structure bounding box plus a 2-block margin per
horizontal side. Before any evaluation, the budget
`(sizeX + 4) × (sizeZ + 4) × (sizeY + 40)` must not exceed
`LIMITS.maxSimulationVolume` (1,048,576), otherwise `LIMIT_SIMULATION_VOLUME` is thrown.
Structures near the maximum structure volume can therefore exceed the simulation budget
by design. At most 131,072 written positions may be simulated. World Y is bounded to `[-64, 320)`; X/Z anchors are bounded to ±2,147,483,647 (negative coordinates
and chunk crossings are supported) subject to the budget.

## Limitations

- Heightmap terrain only: no caves, overhangs, or terrain replacement.
- Only `pillar_axis` and `minecraft:cardinal_direction` states rotate; other directional
  states are preserved verbatim.
- Support is adjacency-based; no material strength, falling blocks, or liquid flow.
- Explicit air above terrain is a no-op; explicit air inside terrain is carve intent and
  rejects under the preserve policy.

The CLI defaults to world position (0,65,0) and accepts --origin x,y,z to change the rotated box minimum. This world position is independent of the model-space reporting origin used for conversion. Generated placement reports use (-1,65,15) to exercise negative coordinates and chunk edges. See build/examples/reports/placements.json for individual decisions.
