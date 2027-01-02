# @circi/e2e

## 0.0.4

### Patch Changes

- [#72](https://github.com/cir-ci/repo/pull/72) [`41949bd`](https://github.com/cir-ci/repo/commit/41949bd5afdf0add871c0839187a1174c8085e74) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The end-to-end suite now also covers the new design, for its most important path: a reviewer opens a review from Inbox and approves it, and the person who asked sees it without a reload.

- [#72](https://github.com/cir-ci/repo/pull/72) [`41949bd`](https://github.com/cir-ci/repo/commit/41949bd5afdf0add871c0839187a1174c8085e74) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Tidied the code behind the kept keyboard focus, mentions and the new design's end-to-end test. Nothing changes for you.

## 0.0.3

### Patch Changes

- [#61](https://github.com/cir-ci/repo/pull/61) [`0b5932e`](https://github.com/cir-ci/repo/commit/0b5932ea2cd6f509c2281c3105e7e4f477e296f9) Thanks [@michaelhazan](https://github.com/michaelhazan)! - With Docker Compose, the Postgres password can contain any characters. One with `/`, `#` or `?`, which `openssl rand -base64` often makes, stopped the server from starting with "Invalid URL". Nothing to do when you upgrade, with one exception: if you changed the password inside Postgres and percent-encoded it in `deploy/.env` to make it work, write it there as it is. `.env.example` no longer suggests `change-me`; if that's your password, change it.

- [#61](https://github.com/cir-ci/repo/pull/61) [`0b5932e`](https://github.com/cir-ci/repo/commit/0b5932ea2cd6f509c2281c3105e7e4f477e296f9) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Docker Compose runs the released image, `ghcr.io/cir-ci/circi`, instead of building one from your checkout, so an update no longer installs unreleased code or compiles Rust on your server. The version is the release your checkout belongs to, or `CIRCI_VERSION` in `deploy/.env`.
  
  To upgrade: `git fetch --tags`, check out the newest release's tag (`git checkout @circi/server@<version>`), then `docker compose up -d` in `deploy/`, with the same `-f` files as before. Don't run it from `main`, which can name an image that isn't published yet. Your data stays where it is, and `--build` is no longer needed. If you've been running a build of `main`, only move to a release that is at least as new: database migrations only go forward. If you changed CirCI's code or its Dockerfile, keep building it by adding `-f docker-compose.build.yml`.
  
  With the Caddy overlay, Caddy is the released `ghcr.io/cir-ci/circi-caddy` too, at the same version, and is updated with the app. It has the Route53 module. **If you changed `deploy/caddy/Dockerfile`, for another DNS provider say, add `-f docker-compose.caddy-build.yml` after the Caddy overlay and keep `--build`**; without it you'd run the released Caddy, and the certificate of your sites domain couldn't be renewed. Your certificates stay in their volume either way.

- [#56](https://github.com/cir-ci/repo/pull/56) [`4b98e62`](https://github.com/cir-ci/repo/commit/4b98e625b797f217a27f583b2c03348b8413c2df) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The end-to-end checks that broke when each package got its own Vitest config work again. The Compose smoke test runs @circi/storage's live tests from that package's folder. The visual run (`pnpm test:visual`) receives the `CIRCI_*` settings through Turborepo again, and its uploader looks for the captures at the repository root, where the visual project writes them, so the design system's screenshots upload again.

- [#64](https://github.com/cir-ci/repo/pull/64) [`028b08a`](https://github.com/cir-ci/repo/commit/028b08a442a43819fde106368d0fb49638a1adbb) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The end-to-end tests no longer fail now and then because a random background is the color of the mark they move.

- [#53](https://github.com/cir-ci/repo/pull/53) [`d7e643c`](https://github.com/cir-ci/repo/commit/d7e643cc99088f127e5b8cb3ea410a89969b56b4) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Each package now typechecks, tests and builds on its own, with its configs from three new config packages: `@circi/typescript-config` (one tsconfig per kind of package), `@circi/vitest-config` (one Vitest config per kind) and `@circi/tsdown-config` (one build config per built package). Turborepo caches every package's typecheck and tests separately, so a change reruns only the packages it touches and the ones that depend on them, and a release's version bumps no longer rerun the whole gate. Nothing in what the packages ship changes: the built output is byte for byte the same.

- [#57](https://github.com/cir-ci/repo/pull/57) [`f16b179`](https://github.com/cir-ci/repo/commit/f16b179813a2867e5aa1626213ef28017465471f) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Tests now run on a real Postgres server instead of PGlite, an in-process copy of Postgres. Each test file gets its own database, copied from one migrated template database on that server. Each PGlite database had used several gigabytes in the test process. Now the server holds the data, so the gate's test jobs need much less memory. On your machine, Testcontainers starts a `postgres:18-alpine` container the first time and later runs reuse it, so Docker must be running. On CI, and anywhere `CIRCI_TEST_DATABASE_URL` is set, the tests use that server instead. Production code is unchanged.

## 0.0.2

### Patch Changes

- [#49](https://github.com/cir-ci/repo/pull/49) [`ac0f3fe`](https://github.com/cir-ci/repo/commit/ac0f3feef038a27e98e40274571c9f9dbd068483) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The GitHub App end-to-end test now waits for the "can't reach GitHub" banner to leave the project page, instead of counting it at the first paint, when the page is still drawn from the browser's stored copy of the project.

## 0.0.1

### Patch Changes

- [#28](https://github.com/cir-ci/repo/pull/28) [`0b9c42d`](https://github.com/cir-ci/repo/commit/0b9c42d44d7f54256aba09983b62a399491b5afe) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The webhook retry end-to-end test no longer fails when it catches a retry in progress: on its sped-up clock a retried job can be running its next attempt when the test looks, so it accepts pending or running, with at least two attempts.

- [#34](https://github.com/cir-ci/repo/pull/34) [`3d7a9f9`](https://github.com/cir-ci/repo/commit/3d7a9f96ca6e11e1f251d77a3a3ab57a71b9b7a2) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Server-side test cleanup, with nothing to change in how the app or the packages behave: shared helpers for seeded builds and members, the mail fake, sign-in by email code, PNG builders, temp directories, the auth secret and fake timers; duplicated and wrapper-only tests removed (each assertion still has a test that covers it); fixed waits in the live-stream tests replaced by ordered marker events; one database per file in the triage tests; the CLI's slow spawned test kept only where the exit code matters. `@circi/vitest`'s slow plugin test (a real nested Vitest run in Chromium) now runs as its own `pnpm test:vitest` task, part of `pnpm gate`, instead of on the Node tests' critical path.
