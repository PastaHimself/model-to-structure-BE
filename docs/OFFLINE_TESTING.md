# Offline testing

Install once with npm ci. With dependencies available, run npm run verify. This builds, typechecks, lints, runs Vitest and validates generated examples. Read build/reports/verification.json and verification.md. A failing required check returns nonzero. GUI checks are deferred.

Use npm run test:unit, test:integration, test:regression, test:property or test:compatibility to isolate failures. The official sample and independent Prismarine decoder exercise binary compatibility. npm run examples regenerates the example library. npm run benchmark separately refreshes docs/BENCHMARKS.md on the current machine. Timings depend on system load.

The verifier checks for all five test directories in the Vitest JSON result, rejects skipped tests, snapshots all generated example files twice, and compares SHA-256 digests. It parses every example binary with Prismarine NBT, checks the generated previews and validates pack references. A rejected simulation is a valid outcome when the reported invariants hold. See build/examples/reports/placements.json for individual decisions.
