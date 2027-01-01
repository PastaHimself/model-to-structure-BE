# Blockbench to Bedrock Structure Converter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a deterministic, offline, reusable TypeScript engine and `m2s` CLI that converts static Blockbench Generic Model cuboids into validated Bedrock `.mcstructure` assets, previews, behavior packs, and placement simulations.

**Architecture:** A pure core engine separates unknown-input validation, normalization, voxelization, materials, structure/NBT coding, inspection, preview, pack generation, and simulation. Node adapters provide filesystem and CLI access; prismarine-nbt independently decodes compatibility tests.

**Tech Stack:** Node.js 22 LTS, strict TypeScript 5.9, npm, Vitest 3.2, prismarine-nbt 2.10, ESLint 10 with typescript-eslint, typed arrays, SVG/standalone HTML.

**Spec:** `docs/ARCHITECTURE.md` and `docs/COMPATIBILITY.md`; user requirements are the acceptance criteria.

## Global Constraints

- No TypeScript `any`; external values enter as `unknown` and are validated before use.
- CPU-only, offline after npm installation; no AI, Minecraft, Blockbench GUI, Blender, GPU, cloud, or remote service is required by conversion/tests.
- Structure version 1 is real little-endian NBT, never JSON disguised as binary.
- Default terrain behavior preserves untouched positions with `-1`; explicit air is distinct.
- Identical normalized input/configuration produces byte-identical output; occupancy is palette- and element-order-invariant.
- Target Bedrock 1.26.70; keep binary, block, feature, manifest, and engine versions distinct.
- Do not implement terrain noise, rivers, complete terrain replacement, rotated/mesh geometry, or a Blockbench plugin in the core phases.
- Every phase starts with a failing test and ends with typecheck, lint, relevant tests, review, and `npm run verify` once that gate exists.

## Review Focus

1. Binary axis order/tag types/trailing bytes: pin the 2 × 3 × 4 fixture at indices 1, 4, and 12 and decode with prismarine-nbt plus the strict reader.
2. Invalid external input and allocation attacks: test malformed JSON/NBT, duplicate/missing UUIDs, cycles, NaN, excessive dimensions, and invalid lengths before allocation.
3. Geometry loss and ordering: test exact half-open volumes, fractional disappearance, reversed elements/outliner, ties, negative coordinates, and four rotations.
4. Terrain and materials: test `-1` versus explicit air, explicit-only carving, resolution precedence, typed states, unknown-material errors, and palette-invariant occupancy.
5. Automation safety: test one-JSON stdout, stderr progress, stable exit codes, output collisions, path traversal, deterministic batches, offline verification, and honest DEFERRED/NOT IMPLEMENTED reporting.

## Offline implementation status

All ten core phases have implementations and automated coverage. The historical tasks below record the original development sequence. Checkmarks indicate verified deliverables. Unchecked process steps lack a complete record of the original failing run or are external follow-ups. See build/reports/verification.md for the current gate and docs/LIMITATIONS.md for deferred work.

## Tasks

### Task 1: Project setup and compatibility

**Files:** Create `package.json`, `tsconfig.json`, `eslint.config.js`, `vitest.config.ts`, `.gitignore`, `docs/COMPATIBILITY.md`, `docs/ARCHITECTURE.md`.

- [ ] Write a smoke test importing the future public engine and run it to confirm FAIL (module absent).
- [x] Add strict build/test/lint configuration and pinned dependencies; run npm install and the smoke test.
- [x] Record researched versions, source dates, fixture licenses, contradictions, and limits in the two docs.
- [x] Run typecheck/lint/test and commit the setup separately.

### Task 2: NBT and structure vertical slice

**Files:** Create `src/core/nbt/*`, `src/core/structure/*`, `tests/unit/nbt.test.ts`, `tests/unit/structure.test.ts`, `tests/compatibility/prismarine.test.ts`.

**Interfaces:** `encodeNbt(root: NbtRoot): Uint8Array`; `decodeNbt(bytes: Uint8Array): NbtRoot`; `encodeStructure(data: StructureData): Uint8Array`; `decodeStructure(bytes: Uint8Array): StructureData`.

- [ ] Write failing 2 × 3 × 4 tests for size, indices 1/4/12, two layers, `-1`, palette deduplication/order, root hierarchy, tag types, and little-endian bytes.
- [ ] Write failing negative tests for malformed tags, invalid indices/layers, truncation, excess allocation lengths, and trailing bytes.
- [x] Implement generic NBT writer/strict reader and structure encoder/decoder with pre-allocation validation.
- [x] Add prismarine-nbt independent decoding; do not make the writer its own only acceptance oracle.
- [x] Run focused tests, typecheck, lint, review, and commit.

### Task 3: Blockbench 5 importer

**Files:** Create `src/core/importer/*`, `src/core/model.ts`, `src/core/diagnostics.ts`, `tests/unit/importer.test.ts`.

**Interfaces:** `parseBbmodel(text: string): unknown`; `importBbmodel(input: unknown): ImportResult` returning normalized elements, groups, textures, metadata, and diagnostics.

- [ ] Write failing tests for elements/cubes, UUID groups/outliner, nesting, origins, negative/fractional coordinates, textures, metadata, and export versus visibility flags.
- [ ] Write failing diagnostics tests for invalid JSON/version/format, duplicate/missing UUIDs, cycles/depth/count limits, invalid coordinates, zero volume, unsupported type/rotation/inflate, empty models, and invalid materials.
- [x] Implement manual `unknown` validators and normalized immutable cuboids with UUID, name, group path, bounds, pivot, role, priority, and source metadata.
- [x] Retain valid unreferenced elements with a diagnostic; never substitute bounding boxes for rotated geometry.
- [x] Run focused tests, typecheck, lint, review, and commit.

### Task 4: Scaling and voxelization

**Files:** Create `src/core/voxelization.ts`, `src/core/limits.ts`, `tests/unit/voxelization.test.ts`, `tests/property/geometry.test.ts`.

**Interfaces:** `voxelize(model: NormalizedModel, options: VoxelizationOptions): VoxelGrid`.

- [ ] Write failing tests for mutually exclusive scaling, target height, uniform scale, origin, negative coordinates, invalid factors, and pre-allocation limits.
- [x] Pin `[0,0,0]→[1,1,1]` = 1 and `[0,0,0]→[4,4,4]` = 64, tolerance, center sampling, thin/lost geometry, and no implicit inflation.
- [x] Test priority/order-independent overlaps, ties, preserve/carve, explicit air, counts, material distribution, and six-face connected components.
- [x] Implement typed-array grids, transform/anchor reports, deterministic conflict resolution, and resource checks.
- [x] Run focused/property tests, typecheck, lint, review, and commit.

### Task 5: Materials and palettes

**Files:** Create `src/core/materials/*`, `src/core/block-registry.ts`, `tests/fixtures/block-registry.json`, `tests/unit/materials.test.ts`.

**Interfaces:** `resolvePalette(config: PaletteConfig): ResolvedPalette`; `resolveElementMaterial(element, context): BlockPermutation`.

- [ ] Write failing precedence tests: element override → nearest mapped group → texture mapping → explicit fallback; unknown materials must fail.
- [x] Test all required presets, custom JSON palettes, Boolean/int/string states, directional/log/leaf states, invalid values, and palette-invariant occupied coordinates.
- [x] Implement the original minimal verified registry and deterministic permutation deduplication/sorting.
- [x] Run focused tests, typecheck, lint, review, and commit.

### Task 6: Golden pine regression

**Files:** Create `examples/models/pine_01.bbmodel`, `tests/regression/pine.test.ts`, `tests/integration/pipeline.test.ts`.

- [ ] Write the exact five-cuboid fixture and failing assertions for 7 × 11 × 7, anchor (3,0,3), ground 0, five trunk wins, 9 logs, 162 leaves, 171 occupied, 368 untouched, and 539 entries per layer.
- [x] Independently decode binary and assert every secondary entry is `-1`.
- [x] Test reversed element/outliner order, relocation, palette swaps, repeated conversion, negative coordinates, inheritance, overrides, and rejected unsupported geometry.
- [x] Implement only generic fixes revealed by the tests; never hardcode pine behavior.
- [x] Run regression/integration/compatibility tests, review, and commit.

### Task 7: Reusable engine and CLI

**Files:** Create `src/index.ts`, `src/core/engine.ts`, `src/cli.ts`, `src/node/*`, `tests/integration/cli.test.ts`.

- [ ] Write failing CLI tests for `check`, `convert`, `inspect`, `batch`, `pack`, `validate-pack`, `simulate`, `preview`, and `verify`, including `--help`, `--json`, and stable exit codes.
- [ ] Assert JSON stdout is exactly one valid response and progress is stderr-only; test safe outputs, collisions, traversal, batch determinism, and noninteractive operation.
- [x] Implement the pure engine facade and thin Node/CLI adapters with documented `npx m2s`/`node dist/cli.js` equivalents.
- [x] Run CLI/integration tests, review, and commit.

### Task 8: Offline previews

**Files:** Create `src/core/preview.ts`, `tests/unit/preview.test.ts`.

- [ ] Write failing tests that decode a binary fixture first, then verify top/front/side/isometric/Y-layer SVG geometry, colors, transparency, overlays, and standalone HTML controls/data.
- [x] Implement deterministic CPU SVG and local HTML with orbit/zoom/pan, legend, counts, layer filtering, and bounds/anchor toggles; no server or CDN.
- [x] Add structural/snapshot tests that require no manual visual inspection.
- [x] Run tests/review and commit.

### Task 9: Behavior packs

**Files:** Create `src/core/behavior-pack.ts`, `examples/forest.json`, `tests/unit/behavior-pack.test.ts`, `tests/integration/pack.test.ts`.

- [ ] Write failing tests for manifest/structures/features/feature_rules, verified versions, stable name UUIDs, namespaces, filenames, biome filters, density, rotations, ground/surface placement, constraints, weights, and reference validation.
- [x] Implement pure pack-plan generation plus safe Node writing/validation; keep generated output separate from sources and reject invalid `.mcpack` requests rather than emitting fake archives.
- [x] Run pack validation offline, review, and commit.

### Task 10: Deterministic simulation

**Files:** Create `src/core/simulation.ts`, `tests/unit/simulation.test.ts`, `tests/integration/simulation.test.ts`.

- [ ] Write failing scenario tests for flat/hills/slopes/cliffs/rocky/water/shore/uneven/existing vegetation/negative coordinates/chunk crossings and 0/90/180/270 rotations.
 [ ] Test ground contact, roots, floating, burial, preserve/carve, constraints, collisions, anchors, rotated states, JSON invariants, and at least 100 seeded attempts with accepted/rejected counts.
- [x] Implement a bounded deterministic voxel-grid simulator, explicitly not a Minecraft runtime equivalent.
- [x] Run tests/review and commit.

### Task 11: Original example library

**Files:** Create original tall/wide/asymmetric pines, boulders, fallen log, roots, rock arch models and `scripts/generate-examples.ts`.

- [ ] Write failing tests for distinct silhouettes, editable sources, palette/batch configs, and complete offline generation.
- [x] Implement `npm run examples` to emit structures, reports, previews, pack, and simulation examples without network or interaction.
- [x] Run generation twice and compare hashes; review and commit.

### Task 12: Verification, benchmarks, CI, and documentation

**Files:** Create `scripts/verify.ts`, `scripts/benchmark.ts`, `.github/workflows/ci.yml`, remaining docs and reports.

- [ ] Write failing verification tests for required commands, independent decoding, pack/preview/simulation checks, repeat determinism, nonzero failure, and explicit PASS/FAIL/WARNING/DEFERRED/NOT IMPLEMENTED statuses.
- [x] Implement offline `npm run verify`, `build/reports/verification.json` and `.md`; keep expensive benchmarks separate.
- [x] Benchmark 16³, 32³, 64³, 64×128×64, and 64×256×64 on actual hardware; record real environment/measurements only.
- [x] Add CI, README, AI authoring, offline/manual testing, limitations, format/material/voxelization/world-generation docs.
- [ ] Run clean `npm ci`, typecheck, lint, build, all tests, examples, benchmarks, and complete offline verification. Perform final code/security review, commit, push the authorized branch, and open a PR if GitHub write access works.
