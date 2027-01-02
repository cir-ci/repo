# @circi/vitest-config

## 0.0.3

### Patch Changes

- [#65](https://github.com/cir-ci/repo/pull/65) [`17ebde3`](https://github.com/cir-ci/repo/commit/17ebde32dcdd751b400f4f89bbf3b5e6c768b202) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Visual tests of the dashboard's main pages (`pnpm test:visual:pages`), in light and dark, on a desktop and a phone.

## 0.0.2

### Patch Changes

- [#56](https://github.com/cir-ci/repo/pull/56) [`4b98e62`](https://github.com/cir-ci/repo/commit/4b98e625b797f217a27f583b2c03348b8413c2df) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The end-to-end checks that broke when each package got its own Vitest config work again. The Compose smoke test runs @circi/storage's live tests from that package's folder. The visual run (`pnpm test:visual`) receives the `CIRCI_*` settings through Turborepo again, and its uploader looks for the captures at the repository root, where the visual project writes them, so the design system's screenshots upload again.

- [#57](https://github.com/cir-ci/repo/pull/57) [`f16b179`](https://github.com/cir-ci/repo/commit/f16b179813a2867e5aa1626213ef28017465471f) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Node test projects now load workspace packages from their source, as the browser projects already did. Before, Vite's SSR resolution skipped the `@circi/source` condition, so a Node test imported a workspace package's `dist/` build. When that package's build ran alongside the tests in the gate, it was rewriting `dist/`, and tests failed with "Cannot find module".

- [#53](https://github.com/cir-ci/repo/pull/53) [`d7e643c`](https://github.com/cir-ci/repo/commit/d7e643cc99088f127e5b8cb3ea410a89969b56b4) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Each package now typechecks, tests and builds on its own, with its configs from three new config packages: `@circi/typescript-config` (one tsconfig per kind of package), `@circi/vitest-config` (one Vitest config per kind) and `@circi/tsdown-config` (one build config per built package). Turborepo caches every package's typecheck and tests separately, so a change reruns only the packages it touches and the ones that depend on them, and a release's version bumps no longer rerun the whole gate. Nothing in what the packages ship changes: the built output is byte for byte the same.

- [#57](https://github.com/cir-ci/repo/pull/57) [`f16b179`](https://github.com/cir-ci/repo/commit/f16b179813a2867e5aa1626213ef28017465471f) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Tests now run on a real Postgres server instead of PGlite, an in-process copy of Postgres. Each test file gets its own database, copied from one migrated template database on that server. Each PGlite database had used several gigabytes in the test process. Now the server holds the data, so the gate's test jobs need much less memory. On your machine, Testcontainers starts a `postgres:18-alpine` container the first time and later runs reuse it, so Docker must be running. On CI, and anywhere `CIRCI_TEST_DATABASE_URL` is set, the tests use that server instead. Production code is unchanged.

- [#58](https://github.com/cir-ci/repo/pull/58) [`c60fdcf`](https://github.com/cir-ci/repo/commit/c60fdcfe91d2e94b8cdbdfa94105c9ee0cd7e6f8) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The dashboard's browser tests now load the design system (`@circi/ui`) as one pre-built module, not as one module per source file. Each test file opens a fresh page that loads its imports again, so this means about a hundred fewer modules per file. On one worker, the browser page's peak memory fell from 1.4 GB to 1.1 GB, and the run takes about a tenth less time. The CSS modules stay separate, so the token plugin still processes them. A change to `@circi/ui`'s source rebuilds the pre-built module on the next run. A watch session that's already running keeps the module it started with.
