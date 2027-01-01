# @circi/storage

## 0.0.1

### Patch Changes

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - An image that is missing from storage or damaged no longer fails every build that needs it. Its own screenshot fails, with the reason, and the next build that has the image uploads it again. When only the baseline's image is lost, the screenshot shows as changed without a diff image, says why, and needs a decision; such a build is never approved automatically. Local-disk storage now also flushes each file to the disk before counting it as stored, so a power cut can't leave an empty one behind.

- [#53](https://github.com/cir-ci/repo/pull/53) [`d7e643c`](https://github.com/cir-ci/repo/commit/d7e643cc99088f127e5b8cb3ea410a89969b56b4) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Each package now typechecks, tests and builds on its own, with its configs from three new config packages: `@circi/typescript-config` (one tsconfig per kind of package), `@circi/vitest-config` (one Vitest config per kind) and `@circi/tsdown-config` (one build config per built package). Turborepo caches every package's typecheck and tests separately, so a change reruns only the packages it touches and the ones that depend on them, and a release's version bumps no longer rerun the whole gate. Nothing in what the packages ship changes: the built output is byte for byte the same.
