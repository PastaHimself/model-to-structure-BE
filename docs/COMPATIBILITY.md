# Compatibility Matrix

Research retrieval date: **2027-01-01 UTC**. Versions below describe different systems and are intentionally not interchangeable.

## Targets

| Concern | Selected value | Evidence and rationale |
| --- | --- | --- |
| Primary Bedrock engine target | **1.26.70** | Mojang `bedrock-samples` `version.json` identifies `1.26.70.3` (08-12-2026) as latest; its current behavior-pack manifest uses `min_engine_version: [1, 26, 70]`. Source: https://github.com/Mojang/bedrock-samples/blob/main/version.json and https://github.com/Mojang/bedrock-samples/blob/main/behavior_pack/manifest.json, commit `8f675ac1018d3c170a8cc1027421275c7867ad2b`. |
| Minimum supported engine for generated behavior packs | **[1, 26, 70]** | Matches the primary target and current official manifest. Older-engine loading is not claimed without evidence. |
| Structure binary format | **Version 1, uncompressed, little-endian NBT** | Version 1 always stores primary and secondary `TAG_List<TAG_Int>` layers. The current game loads versions 1 and 2. Version 2 arrived in 1.26.50 and compression in 1.26.60; neither is emitted. Source: https://wiki.bedrock.dev/nbt/mcstructure, page dated 2026-12-30. |
| Block permutation `version` | **18168865** (`0x01153c21`, documented as 1.21.60.33) | Bedrock Wiki states this is the value used as of Bedrock 1.26.30. This is a block-state compatibility value, **not** the pack minimum engine. Source: https://wiki.bedrock.dev/nbt/mcstructure#block-palette. |
| `minecraft:structure_template_feature` format | **1.20.30** | Microsoft Learn states this feature requires at least 1.20.30. Some official and community samples still say 1.13.0; the higher documented minimum is used. Source: https://learn.microsoft.com/en-us/minecraft/creator/reference/content/featuresreference/examples/features/minecraft_structure_template_feature?view=minecraft-bedrock-stable, retrieved 2027-01-01. |
| `minecraft:feature_rules` format | **1.13.0** | Matches the current Microsoft palm-tree sample. Source: https://github.com/microsoft/minecraft-samples/blob/main/palm_tree_blocks_and_features/palm_tree_blocks_features/behavior_packs/palm_tree_features/feature_rules/palm_trees.json, commit `5e04b6f719c316b0611f569af0cab7d6e9a2fb26`. |
| Behavior-pack manifest | **format_version 2**, min engine **[1, 26, 70]** | Current Mojang manifest and Microsoft manifest guidance. Sources: https://github.com/Mojang/bedrock-samples/blob/main/behavior_pack/manifest.json and https://learn.microsoft.com/en-us/minecraft/creator/reference/content/addonsreference/packmanifest?view=minecraft-bedrock-stable. |
| Blockbench project format | **.bbmodel format_version 5.0**, `meta.model_format: "free"` | Blockbench 5.0 separated `groups` from `outliner`; `js/formats/generic.ts` registers Generic Model as `free`. Sources: https://blockbench.net/wiki/docs/bbmodel/ and https://github.com/JannisX11/blockbench/blob/master/js/formats/bbmodel.js and `js/formats/generic.ts`, commit `a9603c8f144de07ef2fad03102fe0ef648ff014e`. |
| NBT independent implementation | **prismarine-nbt 2.10.0** | MIT-licensed parser/serializer used to decode test output independently. Source: https://github.com/PrismarineJS/prismarine-nbt, commit `4896b4a2b840be5d061393439aecb81cff48d23a`. |

## Documented contradictions and corrections

- Microsoft Learn's “Latest Platform Version Guidance” still shows `1.21.130` in examples, while Mojang's official sample metadata identifies `1.26.70.3` as latest. The Mojang version metadata and current manifest win for the target; the stale guidance is not treated as the current retail version.
- Microsoft Learn says `minecraft:structure_template_feature` requires format **1.20.30 or newer**, while its sample fragment and Microsoft's palm-tree sample use **1.13.0**. Generated structure features use **1.20.30**; feature rules remain **1.13.0** as verified by the complete sample.
- The prompt's possible assumption of a block named `minecraft:snow_block` is incorrect for the researched vanilla metadata. The verified full-snow block identifier is **`minecraft:snow`**; `minecraft:snow_layer` has Boolean `covered_bit` and integer `height` states.
- Blockbench Generic Model coordinates are model units, not an immutable file-format block size. This project chooses **16 units per block as the documented default convention**, with explicit `--units-per-block`, `--target-height`, or `--uniform-scale` alternatives. The golden fixture uses 1 unit per block.

## Coordinate and binary rules

- Blockbench `from` is inclusive and `to` is exclusive after normalization. X, Y, and Z map directly to structure X, Y, and Z; no hidden axis swap or Z inversion is applied. Minecraft GUI orientation verification is DEFERRED.
- Structure index is `(x * sizeY + y) * sizeZ + z`: Z changes fastest, then Y, then X.
- Primary and secondary layers each contain exactly `sizeX * sizeY * sizeZ` signed 32-bit entries. `-1` means untouched/preserve. Explicit `minecraft:air` is a real palette entry and is not `-1`.
- `structure_world_origin` is `[0, 0, 0]` for entity-free exports. Entities and block-entity data are not generated by the core converter.
- Boolean states serialize as NBT bytes, integer states as NBT ints, and string states as NBT strings. Palette entries contain `name`, `states`, and `version` compounds/tags of the required types.

## Verified vanilla subset

The built-in registry is an original, minimal compatibility fixture derived from Mojang's `metadata/vanilladata_modules/mojang-blocks.json` at commit `8f675ac1018d3c170a8cc1027421275c7867ad2b`, retrieved 2027-01-01. It covers only blocks used by built-in presets and tests, including:

- Oak, spruce, birch, jungle, dark-oak, acacia, and mangrove logs with string `pillar_axis: x|y|z`.
- Corresponding leaves with Boolean `persistent_bit` and `update_bit`.
- Stone, cobblestone, mossy cobblestone, stone bricks, mossy stone bricks, snow, snow layer, ice, packed ice, purpur, end stone, glowstone, sea lantern, amethyst, mangrove roots, and muddy mangrove roots.
- Directional examples including `minecraft:ladder` and `minecraft:stone_button` with integer `facing_direction` values 0–5.

Mojang metadata is **(c) Mojang AB, all rights reserved**, subject to the Minecraft EULA (https://github.com/Mojang/bedrock-samples/blob/main/LICENSE.md). The official metadata file and Mojang binary structures are **not redistributed** here. The minimal registry and all model fixtures are independently authored for this repository. Blockbench source is GPL-3.0 and was inspected for behavior only; no Blockbench source code is copied. Microsoft sample code is MIT, but no sample binary fixture is bundled.

## Fixture provenance

| Fixture | Source | License/redistribution |
| --- | --- | --- |
| `examples/models/pine_01.bbmodel` and all other example models | Original geometry authored for this repository | Original project asset; no third-party model or texture included |
| `tests/fixtures/block-registry.json` | Original minimal data transcription of the verified vanilla subset above | Independent fixture; official Mojang JSON is not bundled |
| Binary test structures | Generated by the implementation and decoded independently with prismarine-nbt | Original test output |
| `tests/fixtures/house1.mcstructure` | Unmodified Microsoft `minecraft-samples` house1, commit `5e04b6f719c316b0611f569af0cab7d6e9a2fb26`; SHA-256 `fd85318c7fd80347fe2d3f342b59c5f5b088f529da03a5f196ed21ba980e8fa0` | MIT; license preserved in `tests/fixtures/Microsoft-Samples-LICENSE.txt` |
| Official Mojang samples and metadata | Consulted online only | Not bundled; Mojang EULA and all-rights-reserved terms remain with the source |

## Version gates and deferred verification

- Structure version 2, compressed structures, entities, and block-entity/tick-queue generation: **NOT IMPLEMENTED**.
- `rotate_around_center` (requires feature format 1.26.20): **NOT IMPLEMENTED**; generated features use origin-corner rotation.
- Blockbench format versions older/newer than 5.0, meshes, OBJ/GLB, rotated cubes, inflation, and nested transforms: **NOT IMPLEMENTED** and rejected with stable diagnostics.
- Loading in Minecraft, Blockbench GUI round-trips, and visual manual inspection: **DEFERRED**. Offline verification never fabricates these results.

## Placement order

The [feature rule distribution](https://learn.microsoft.com/minecraft/creator/reference/content/featuresreference/examples/features/feature_rule_definition?view=minecraft-bedrock-stable) samples horizontal coordinates before evaluating height in zxy order. The [scatter feature](https://learn.microsoft.com/minecraft/creator/reference/content/featuresreference/examples/features/minecraft_scatter_feature?view=minecraft-bedrock-stable) applies relative offsets. Sampling horizontal positions there after resolving height would reuse one height across uneven terrain. The generator therefore samples X and Z in the rule and uses a single chance check per candidate in the wrapper. Both references retrieved 2027-01-01. Runtime behavior remains deferred.

[Bedrock Wiki structure paths](https://wiki.bedrock.dev/nbt/mcstructure.html) (retrieved 2027-01-01) assign the first subdirectory as namespace. The pack emits structures/m2s/pine.mcstructure for m2s:pine. Root-level files would select the default mystructure namespace.
