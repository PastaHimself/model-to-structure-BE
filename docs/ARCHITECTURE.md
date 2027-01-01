# Architecture and Resource Limits

## Design

The package exposes a pure TypeScript conversion engine: callers provide an unknown parsed `.bbmodel` value or JSON text and receive immutable normalized geometry, a structure with typed-array layers, diagnostics, and a report. Node filesystem adapters and the `m2s` CLI sit outside that engine so a future Blockbench plugin can reuse it without Node I/O.

```text
unknown JSON → importer/validator → normalized cuboids → scale/voxelize
→ material resolver/palette → structure model → little-endian NBT writer
→ strict independent reader → inspector → SVG/HTML preview
                                      → behavior pack → offline simulator
```

Concerns are separate modules: import validation, geometry normalization, scaling/voxelization, materials, NBT codec, structure serialization, inspection, preview, behavior packs, simulation, configuration, and CLI. The NBT writer and strict reader share tag definitions but have independent binary loops; compatibility tests additionally decode with prismarine-nbt.

## Determinism

- Palette entries are sorted by block name, typed state key/value, and version; identical permutations are deduplicated.
- Element processing uses explicit priority and stable UUID/material keys, never array order, to resolve overlaps.
- Compound keys and state keys are serialized lexicographically. No timestamps, random UUIDs, host paths, or locale-dependent sorting enter binary output.
- Behavior-pack UUIDs use UUIDv5-style SHA-1 name derivation with a fixed project namespace.
- Simulation uses a local seeded PRNG; no global randomness or wall clock is used.

## Enforceable limits

Limits are checked before allocation. Exceeding one produces a stable `LIMIT_*` diagnostic rather than a crash or unbounded allocation.

| Resource | Default limit |
| --- | ---: |
| Input JSON bytes | 8 MiB |
| Elements / groups / textures | 4,096 / 2,048 / 4,096 |
| Outliner nesting depth | 64 |
| Structure dimensions | X ≤ 64, Y ≤ 256, Z ≤ 64 |
| Structure volume | 1,048,576 voxels (64 × 256 × 64) |
| Voxel visits per conversion | 33,554,432 |
| Palette permutations | 4,096 |
| NBT nesting / collection items | 64 / 2,000,000, also bounded by remaining input bytes |
| Encoded structure bytes | 64 MiB |
| Preview cells | 1,048,576 |
| Preview written positions | 32,768 |
| Simulation written positions | 131,072 |
| Behavior-pack assets | 256 |
| Batch concurrency | 1 (CLI), ceiling 4 |
| Simulation grid volume | 1,048,576 |

These limits target an Intel Core i5 8th-generation CPU with 16 GB RAM and integrated graphics. Two `Int32Array` layers at maximum volume occupy about 8 MiB before temporary storage. Workers, native addons, GPUs, and network services are not used. Benchmarks must justify any future change.

## Geometry and terrain rules

- Scaling modes `units-per-block`, `target-height`, and `uniform-scale` are mutually exclusive. The engine defaults to 16 model units per block and the CLI defaults to one.
- Grid-aligned bounds use exact half-open integer ranges with a `1e-9` tolerance. Fractional bounds use configurable voxel-center sampling or are rejected; geometry is never implicitly inflated.
- Overlap priority is explicit and deterministic. Equal-priority different permutations produce tie diagnostics and a stable permutation/UUID tie-break.
- Default terrain mode is `preserve`: unused positions are `-1`. `carve` requires explicit opt-in and explicit air/carve elements; it never fills the structure bounding box with air.
- Negative transformed bounds are shifted into nonnegative local coordinates. Reports include source origin, offset, transformed anchor, ground level, and dimensions.
- Connectivity uses six-face adjacency. A component is ground-connected when it touches the documented local ground level; other components are reported as floating.

## Extension points

A future terrain generator can consume `StructureData`, `ConversionReport`, anchors, and simulation constraint results. This repository deliberately does not implement continuous noise, rivers, or terrain replacement. Rotated geometry, mesh voxelization, texture matching, and a Blockbench plugin have separate interfaces/follow-up phases and are marked NOT IMPLEMENTED until implemented.
