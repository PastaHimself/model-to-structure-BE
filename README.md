# Model to Structure BE

Convert Blockbench 5 Generic Model cuboids to Bedrock structure files using Node.js 22.12+ or 24 LTS. The CPU-only pipeline runs offline after installation.

```sh
npm ci
npm run build
node dist/cli.js check examples/models/pine_01.bbmodel --json
node dist/cli.js convert examples/models/pine_01.bbmodel --preset spruce --out build/
node dist/cli.js inspect build/pine_01.mcstructure --json
node dist/cli.js preview build/pine_01.mcstructure --out build/views/
node dist/cli.js preview build/pine_01.mcstructure --layer 4 --out build/views/
node dist/cli.js simulate build/pine_01.mcstructure --scenario hills --origin -1,65,15 --seed 42 --json
npm run examples
node dist/cli.js pack examples/forest.json --structures build/examples --out build/forest_bp/
node dist/cli.js validate-pack build/forest_bp/
npm run verify
```

Open `build/views/index.html` locally. The CLI also writes top, front, side and isometric SVG files. Use a separate output directory per preview or pack. Repeating identical writes is safe. Changed files require `--force`. Each file is written separately, so earlier files may remain if another write fails.

The CLI defaults to oak and one model unit per block. Choose one of `--units-per-block 16`, `--target-height 24` or `--uniform-scale 2` (a multiplier relative to 16 units per block). Use `--origin 0,0,0` for the report anchor. Run `node dist/cli.js --help` for command flags. Use `batch models/ --preset spruce --out build/trees` for a directory sharing one palette.

## Engine

```js
import { convertBbmodelJson, createMaterialResolver } from './dist/index.js';
const { bytes, report } = convertBbmodelJson(modelText,
  { unitsPerBlock: 1 }, createMaterialResolver({ preset: 'spruce' }));
```

The library defaults to 16 units per block. Its inputs and results stay in memory. The regression pine occupies 171 of 539 cells, with nine logs, 162 leaves and a local base at (3,0,3).

See the [authoring guide](docs/AI_AUTHORING_GUIDE.md), [architecture](docs/ARCHITECTURE.md), [compatibility matrix](docs/COMPATIBILITY.md), [limitations](docs/LIMITATIONS.md), [offline tests](docs/OFFLINE_TESTING.md), [benchmarks](docs/BENCHMARKS.md) and [optional manual checks](docs/MANUAL_TESTING.md).
