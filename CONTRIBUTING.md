# Contributing to CirCI

The full guide is on the documentation site: **https://circi.dev/contributing/how-to-contribute/**. This is the short version.

- **The critical rule: understand your code.** If you can't explain your change and how it fits the system without an AI tool's help, don't submit it.
- **Disclose AI use.** Name the tool and how much it did, in the pull request. A human reads and edits everything sent to the project. AI-generated media isn't accepted.
- **Bugs:** search issues and discussions (closed ones too), then file a bug report with the issue form. Fill it in completely.
- **Ideas and questions:** open a discussion (Ideas, Q&A). A maintainer turns a well-defined idea into an issue.
- **Pull requests implement an issue.** Small fixes can go straight to a pull request; anything non-trivial starts with an issue so we agree on the shape first. Don't use a pull request to design a feature.
- **Set up:** pnpm 12 (it installs Node 26 itself, from package.json's `devEngines`), Docker for `pnpm dev` and the end-to-end tests. `pnpm install`, `pnpm exec playwright install chromium`, `pnpm dev`.
- **Before you push:** `pnpm format`, then `pnpm gate` (format check, lint, typecheck, tests, build; no Docker). Run `pnpm gate:full` (adds the end-to-end tests) when you touch the server, worker or storage.
- **Changesets:** five things are released: `@circi/cli`, `@circi/vitest`, `@circi/storybook` and `@circi/cypress` (npm) and the app, versioned as `@circi/server` (the `ghcr.io/cir-ci/circi` image). A change to any of them needs a changeset; the app counts as changed when anything in its image does (the server and the packages it uses, the dashboard, `deploy/`). A git hook (husky, installed by `pnpm install`) writes one for you: when a commit changes any package (and, for a released one, what depends on it) and adds no changeset, it creates `.changeset/auto-<sha>.md` from the commit's first line and amends it into the commit (a patch; put `[minor]` or `[major]` in the message for more). Write your own with `pnpm changeset` for a better release note, and the hook leaves it alone; `CIRCI_AUTO_CHANGESET=0 git commit …` skips it. Every package is versioned, private ones too (`apps/*`, `packages/*`, `e2e`, `dev`, `perf`), so a change to any of them needs a changeset with a written note, even a change to tests or docs; don't use `pnpm changeset --empty`. Patch for fixes, minor for new flags or options and for breaking changes before 1.0. CI checks it.
- **Conventions:** [CLAUDE.md](CLAUDE.md) has the layers, naming, copy and test rules; `packages/services/test/layers.test.ts` enforces the layering.
- **Tests are required**, in the smallest kind that covers the change. Anything only tested against a fake of an external service (GitHub, Slack, S3, ...) is said so in the pull request. The live S3 storage tests run when `CIRCI_TEST_S3_ENDPOINT` is set (`CIRCI_TEST_S3_ENDPOINT=http://localhost:9000 pnpm --filter @circi/storage test` with `deploy/docker-compose.s3.yml` up) and are skipped otherwise.
- **Commits** say what changed and why in the subject, explain behavior and reasoning in the body, and stay focused.
- **License:** contributions are licensed like the package they change: the [MIT License](packages/cli/LICENSE) for `packages/cli`, `packages/vitest`, `packages/cypress` and `packages/storybook`, the [GNU GPL v3](LICENSE) for everything else.

## CI

CircleCI runs on every push to a branch of this repository: the `gate` job is `pnpm gate` in its two halves, `pnpm gate:checks` (format check, lint, typecheck) and then `pnpm gate:tests` (tests and build), so the type-aware lint never runs beside the browser tests on the 8 GiB machine. A `changeset` job fails a pull request that changes a published package without a changeset. Releases run on GitHub Actions (`.github/workflows/release.yml`, for npm provenance): merging the Version Packages pull request is the release, and nothing is published until CircleCI's jobs are green for that commit. The `e2e` job (the end-to-end tests on Docker) and `compose-smoke` (the shipped Compose files) run on `main`, nightly, on the release pull request, and on a pull request that touches the server, the worker, storage, `deploy/` or `e2e/` (`scripts/e2e-needed.sh`); on any other they stop at once and pass. A nightly run is a CircleCI scheduled pipeline, which is set up in the CircleCI UI (Project Settings, Triggers) with the pipeline parameter `nightly` set to `true`. Every job reports on every pull request, so all of them can be required status checks.

CircleCI doesn't build pull requests from forks on its own. A maintainer reads the diff and approves the workflows on the pull request, which runs CI on that commit; every later push needs its own approval. A fork's pull request can't change `.circleci/` or `.github/`.

## Rolling back a release

A published version is never rebuilt or replaced: undo it by pointing people at the version before, then release a fix. Example: 0.3.1 is bad, 0.3.0 was good.

- **Image:** `docker buildx imagetools create -t ghcr.io/cir-ci/circi:latest -t ghcr.io/cir-ci/circi:0.3 ghcr.io/cir-ci/circi:0.3.0` (signed in to ghcr.io with write access to packages). The release workflow leaves both tags there until the next version. Going back past a database migration isn't possible: migrations only go forward.
- **npm:** `npm dist-tag add @circi/cli@0.3.0 latest`, and `npm deprecate @circi/cli@0.3.1 "Use 0.3.0"`.
- **Helm chart and Terraform module:** they have no `latest` to move, and the newest version is what people get by default. Say in the GitHub release that the version is bad and which one to pin, and release the fix soon.

Security issues: use the repository's Security tab ("Report a vulnerability"), not a public issue.

Adapted from [Ghostty's contributing guide](https://github.com/ghostty-org/ghostty/blob/main/CONTRIBUTING.md), © Mitchell Hashimoto and Ghostty contributors, MIT License (the notice is on the documentation page above).
