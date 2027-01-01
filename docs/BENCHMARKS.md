# Local benchmark

linux / x64 / v22.16.0 / Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz / 15.38 GiB RAM

One sequential pass per synthetic fixture. Sparse cases use two opposite corners. Times in milliseconds include validation of in-memory input and exclude disk I/O. Peak RSS is cumulative across cases. Throughput includes fixture construction.

| Size | Fill | Occupied | Bytes | Import | Materials | Voxelize | Encode | Total | Peak MiB |
|---|---|---|---|---|---|---|---|---|---|
| 16×16×16 | sparse | 2 | 33034 | 4.71 | 14.91 | 22.95 | 47.00 | 89.57 | 55.65 |
| 16×16×16 | dense | 4096 | 33034 | 0.34 | 7.96 | 47.56 | 3.26 | 59.13 | 57.02 |
| 32×32×32 | sparse | 2 | 262410 | 0.26 | 1.39 | 97.40 | 104.63 | 203.68 | 60.14 |
| 32×32×32 | dense | 32768 | 262410 | 0.18 | 1.45 | 256.72 | 4.91 | 263.27 | 65.80 |
| 64×64×64 | sparse | 2 | 2097418 | 0.24 | 1.93 | 28.96 | 32.14 | 63.27 | 72.97 |
| 64×64×64 | dense | 262144 | 2097418 | 0.80 | 0.48 | 240.32 | 32.94 | 274.54 | 78.45 |
| 64×128×64 | sparse | 2 | 4194570 | 0.45 | 1.35 | 49.12 | 62.69 | 113.61 | 93.07 |
| 64×128×64 | dense | 524288 | 4194570 | 0.10 | 1.43 | 343.67 | 57.32 | 402.51 | 103.65 |
| 64×256×64 | sparse | 2 | 8388874 | 0.57 | 1.22 | 86.16 | 105.10 | 193.05 | 125.03 |
| 64×256×64 | dense | 1048576 | 8388874 | 0.36 | 1.20 | 667.48 | 114.40 | 783.45 | 135.77 |

Sequential throughput 3.65 models/s including process startup.
