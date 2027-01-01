# Offline examples

Run `npm run examples` from the repository root. The command builds the TypeScript sources and runs `src/scripts/generate-examples.ts` without network access or a Minecraft runtime.

## Editable inputs

- `models/*.bbmodel` are original Blockbench free-model files with named groups and axis-aligned cube elements. Edit them in Blockbench; the current converter intentionally rejects rotated, stretched, and inflated geometry.
- `materials.json` is the batch manifest. Each entry maps a structure key to its bbmodel and a `createMaterialResolver` configuration. `unitsPerBlock: 1` makes one model unit equal one block.
- `forest.json` is a `generateBehaviorPack` configuration. Every asset uses the same value for `id` and `structure`; for example, key `pine_01` supplies `build/examples/pine_01.mcstructure` and becomes `structures/m2s/pine_01.mcstructure` in the namespaced behavior pack.

The original `models/pine_01.bbmodel` is a compatibility fixture and is not rewritten by the generator.

## Generated outputs

The generator updates individual files inside the dedicated `build/examples` output directory:

- `<id>.mcstructure` — deterministic version-1 structure binaries;
- `reports/<id>.json` — source hashes, conversion diagnostics and reports, binary hashes, and preview counts;
- `reports/summary.json` — all example reports plus behavior-pack validation;
- `previews/<id>.html` — standalone interactive offline preview;
- `previews/<id>.svg` — isometric SVG preview;
- `previews/<id>.json` — binary-derived preview data;
- `forest_bp/` — complete behavior pack, re-read and validated with `validateBehaviorPackFiles` after generation.

Outputs contain no timestamps, random identifiers, absolute paths, or environment details, so repeated runs are byte-identical.

The layered boulder overrides the batch scale to 0.8 units per block. The tall pine demonstrates a relative placement offset and an air-only intersection constraint. The examples command also writes reports/placements.json with 360 attempts across the nine structures.
