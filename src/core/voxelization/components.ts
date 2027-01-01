import type { BlockPermutation } from '../structure/index.js';
import type { Vec3 } from '../types.js';
import type { ComponentReport } from './types.js';

export function findComponents(
  primary: Int32Array,
  palette: readonly BlockPermutation[],
  size: Vec3,
  groundLevel: number,
  scratch: Uint8Array,
): readonly ComponentReport[] {
  const [sizeX, sizeY, sizeZ] = size;
  const layerSize = sizeY * sizeZ;
  const queue = new Int32Array(primary.length);
  const components: ComponentReport[] = [];
  scratch.fill(0);

  const solid = (index: number): boolean => {
    const paletteIndex = primary[index];
    if (paletteIndex === undefined || paletteIndex < 0) return false;
    return palette[paletteIndex]?.name !== 'minecraft:air';
  };

  for (let start = 0; start < primary.length; start += 1) {
    if (scratch[start] === 1 || !solid(start)) continue;
    let head = 0;
    let tail = 0;
    queue[tail] = start;
    tail += 1;
    scratch[start] = 1;
    let componentSize = 0;
    let touchesGround = false;
    const minimum: [number, number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
    const maximum: [number, number, number] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];

    const enqueue = (x: number, y: number, z: number): void => {
      if (x < 0 || y < 0 || z < 0 || x >= sizeX || y >= sizeY || z >= sizeZ) return;
      const index = (x * sizeY + y) * sizeZ + z;
      if (scratch[index] === 1 || !solid(index)) return;
      scratch[index] = 1;
      queue[tail] = index;
      tail += 1;
    };

    while (head < tail) {
      const current = queue[head];
      if (current === undefined) throw new Error('Component queue entry is missing');
      head += 1;
      const z = current % sizeZ;
      const y = Math.floor(current / sizeZ) % sizeY;
      const x = Math.floor(current / layerSize);
      componentSize += 1;
      touchesGround = touchesGround || y === groundLevel;
      minimum[0] = Math.min(minimum[0], x);
      minimum[1] = Math.min(minimum[1], y);
      minimum[2] = Math.min(minimum[2], z);
      maximum[0] = Math.max(maximum[0], x);
      maximum[1] = Math.max(maximum[1], y);
      maximum[2] = Math.max(maximum[2], z);
      enqueue(x - 1, y, z);
      enqueue(x + 1, y, z);
      enqueue(x, y - 1, z);
      enqueue(x, y + 1, z);
      enqueue(x, y, z - 1);
      enqueue(x, y, z + 1);
    }
    components.push({
      id: components.length,
      size: componentSize,
      min: minimum,
      max: maximum,
      touchesGround,
    });
  }
  return components;
}
