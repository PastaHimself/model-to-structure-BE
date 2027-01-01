# Authoring static models

Start with examples/models/pine_01.bbmodel. Set meta.model_format to free and format_version to "5.0". Give each cube and group a unique UUID. Put group records in groups and nest their UUIDs with children in outliner. Reference a cube by UUID exactly once. Set export to false to omit geometry. Visibility only controls the viewport.

Use XYZ coordinates with Y up, minimum inclusive and maximum exclusive. Coordinates may be negative. Use finite positive spans, zero rotation and zero inflate. The CLI examples use one unit per block. At fractional scale the converter tests voxel centers. Select --fractional-mode error to require alignment. Inspect disappearing elements and thin-detail diagnostics before increasing resolution. The origin is a source point. Scaling and the normalization offset map it to transformedAnchor. Ground level is local Y.

## Materials

Put `"m2s":{"material":"trunk","priority":100}` on a trunk group and use canopy with lower priority on the crown. Higher priority wins. A cube material overrides its nearest mapped group, then texture mappings and an optional fallback apply. Use --palette with a JSON resolver config, for example

```json
{"preset":"spruce","groups":{"branches":"trunk"},"textures":{"needles":"canopy"},"materials":{"beam":{"block":"minecraft:spruce_log","states":{"pillar_axis":"x"}}}}
```

Use Boolean, integer and string values with their original JSON types. The bundled registry covers a subset of blocks. Presets include oak, spruce, birch, jungle, dark_oak, acacia, mangrove, stone, mossy_stone, snowy and fantasy. Keep unknown mappings unresolved until the correct block is known.

Unwritten positions remain -1 in both layers. An explicit air material writes air. For designated carving elements set m2s.carve and choose --terrain-mode carve. Use the same geometry and priorities across palette variants.

## Automated correction

1. Run `node dist/cli.js check model.bbmodel --preset spruce --json`. Read one stdout JSON value. Exit 0 means success, 1 means validation or verification failed, 2 means usage error, 3 means I/O error.
2. On error read error.code, message and available elementUuid, groupPath or jsonPath fields. Fix DUPLICATE_UUID references, remove competing scale options for SCALE_OPTIONS_EXCLUSIVE, and reduce units per block for GEOMETRY_LOST. Resolve tied conflicts with explicit priorities.
3. Repeat check, then convert with identical options and --out build. For a homogeneous directory use batch instead of convert. Batch is sequential, sorted and capped at 256 models.
4. Inspect the binary and compare dimensions and counts to the report. Preview individual layers with --layer. Simulate several seeds and orientations, then run `node dist/cli.js verify --all --json` in the repository.

## Bedrock output

The uncompressed little-endian v1 structure stores two integer index lists in structure.block_indices and permutations in structure.palette.default.block_palette. Z varies fastest, with index (x × sizeY + y) × sizeZ + z. Normal exports use world origin zero. A report anchor does not change placement in Bedrock.

Pack configuration selects a namespace, biome tags, candidate density, percentage chance, weighted assets and rotation. Structure keys resolve under --structures or beside the config. Apply scale during conversion. Set groundLevel and relative offsets explicitly. The rule samples surface height before asset-specific offsets. Validate generated directories with validate-pack. The validator targets this generator's subset of the format.
