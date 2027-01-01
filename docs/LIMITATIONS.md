# Scope

Implemented for static axis-aligned Blockbench Generic Model cubes and uncompressed Bedrock structure v1. The registry is intentionally partial. Custom registry data needs independent target verification. Explicit air replaces terrain. The CLI processes one model at a time. Previews accept up to 32,768 written cells and simulations up to 131,072. Conversion and inspection retain the full 1,048,576-cell limit.

Experimental behavior-pack placement and offline simulations approximate terrain and constraints. The validator checks the generated subset, without a game engine. Runtime behavior and Blockbench GUI round-tripping are DEFERRED.

NOT IMPLEMENTED — rotated or inflated cubes, nested nontrivial transforms, mesh/OBJ/GLB voxelization, automatic texture matching, Blockbench plugin, structure v2, compression and .mcpack archives. Terrain generation and world modification are outside scope.
