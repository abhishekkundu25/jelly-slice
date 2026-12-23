# Reference cutter

A frozen copy of `src/geometry`, `src/physics` and `src/wasm` as of commit `92dec14`, before the work on cutting. It defines what "the same pieces" means, and its physics is the exact solver of that commit, so that the time from a cut to the next frame can be compared too. Do not edit it: every figure in `docs/research/cutting.md` is relative to it.

`seams.ts` is `src/render/seams.ts` as of commit `a077200`, for the same reason: `src/geometry/seams.ts` must find the same partners and gaps.

The compiled solver has one change since: the true slope of the fold force, as in `bench/reference`.
