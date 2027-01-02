# @circi/vitest

## 0.6.0

### Minor Changes

- [#65](https://github.com/cir-ci/repo/pull/65) [`17ebde3`](https://github.com/cir-ci/repo/commit/17ebde32dcdd751b400f4f89bbf3b5e6c768b202) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Uploads send the pull request's title, where the CI knows it (GitHub, Gitea, GitLab and Jenkins), and the first line of the commit's message, so builds are easy to tell apart in the dashboard. Older servers ignore them.

## 0.5.0

### Minor Changes

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Emptying the capture folder before a run removes only CirCI's own captures. With a custom `dir`, the folder inside it (`<dir>/vitest`, `<dir>/cypress`, `<dir>/storybook`) used to be deleted whole, with any files of yours in it. Images of yours that stay there are uploaded as screenshots, with a line in the log that counts them, so give `dir` a folder of its own. `@circi/vitest` keeps a list of its captures there, `.circi-captures.json`. Runs at the same time in one checkout each need their own `dir`.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Uploads tell the server when a pull request comes from a fork. Known on GitHub, Gitea, GitLab, CircleCI, Buildkite, Jenkins and Azure Pipelines; Bitbucket doesn't say. Servers that don't know the field ignore it.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - On GitHub Actions, a build carries the commit, branch and pull request it is about:
  
  - `workflow_run`: those of the run it follows, with a fork's branch as `owner:branch`.
  - `issue_comment`, `issues`, `check_suite`, `repository_dispatch` and other events that run on the default branch's latest commit: the commit and branch that are checked out, and no branch when that is the default one. If such a job does screenshot the default branch, set `CIRCI_BRANCH`.
  - `merge_group`: the pull request's number and the branch the queue merges into.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A pull request no longer shows other people's changes as its own. `actions/checkout` on `pull_request`, and GitLab's merged results pipelines and merge trains, check out the pull request merged into today's base branch, so its screenshots hold everything already merged there; they were compared with the older commit the branch forked from. They are now compared with the base commit it was merged into. A job that checks out the pull request's own head still compares with the fork point.
  
  One case remains: when a `workflow_run` job uploads screenshots that a `pull_request` job took, it can't tell what that job had checked out and compares with the fork point. Check out the pull request's head in the job that takes them (`ref: ${{ github.event.pull_request.head.sha }}`).

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Screenshots named in Hebrew, Japanese, Cyrillic and other scripts no longer overwrite each other: a name keeps its letters instead of losing everything outside a to z.
  
  - **Names that change**: a screenshot whose test title, name or story title has letters of a script other than Latin gets a new name, once, and shows up as added (and its old name as removed): `דף הבית 1` was `-1` and is `דף-הבית-1`. That includes a Greek symbol in an English title: `5 Ω` was `5-` and is `5-Ω`. Latin names stay exactly as they were, accented ones included.
  - In `@circi/vitest` and `@circi/cypress`, two different names in one test file that come out as the same file, such as `price: 5` and `price: $5`, now fail the second test and name both. The second used to replace the first without a word. On macOS and Windows so do names that differ only in case (`Button`, `button`), which are one file there. Taking the same name again, as a retried test does, is fine, and a retried Vitest test now gives its unnamed screenshots the names of its first try.
  - `@circi/storybook` never gives two stories one name, and refuses a story whose two different viewports share a name.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - **Changed default:** in a sharded build, the time `wait` allows for the result (`--timeout`, 10 minutes) counts from when every shard has uploaded, not from this shard's own upload, so a slow or queued shard no longer fails the others. A job waits up to 30 minutes for the other shards (or `--timeout`, if that is longer) and then says that they are what is missing.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - **Before you upgrade: what can turn a passing CI job red, and what to do.**
  
  - **`wait` without a result fails**: the upload failed, no screenshot was taken, or CI has no `CIRCI_TOKEN` or `CIRCI_API_URL`. Fix the token, or drop `wait` in jobs that aren't meant to upload, such as GitLab branch pipelines in a fork or on unprotected branches with a protected variable.
  - **A `wait` or `strict` in the root Vitest config** also holds for projects with a `circi()` of their own, and for a `new CirciReporter()` in `reporters`, that don't set it themselves. Set `wait: false` in those that aren't a gate. A CirciReporter given as a path or held in a class of your own beside `circi()` only adds its `wait` and `strict`: give its `name` and other options to `circi()`.
  - **A root `circi()` that no project uses**, with `wait` or `strict`, fails the run, on Vitest 4 too. Add `extends: true` to the projects, or `circi()` to their own configs.
  - **GitHub jobs that run on the default branch's latest commit without being about it** no longer count as builds of the default branch, so they aren't approved by default and the baseline doesn't move: `repository_dispatch`, `issue_comment`, `issues`, `label`, `milestone`, `discussion`, `discussion_comment`, `check_run`, `check_suite`, `status`, `page_build`, `gollum`, `watch`, `fork`, `public`, `delete`, `branch_protection_rule`, and a `workflow_run` that follows one of these. If such a job screenshots the default branch, set `CIRCI_BRANCH` to its name. `push`, `schedule` and `workflow_dispatch` don't change.
  - **Vitest runs that silently sent nothing now upload** (`--reporter`, a string `reporters`, monorepo projects). Their first build has everything as added: approve it once.
  - **Names in other scripts than Latin change once**, a Greek symbol in an English title included, and so do the names of every browser after the first in one Vitest run (`primary@firefox`). They show as added and removed: approve them once.
  - **Two names for one file fail the run** in Vitest and Cypress (`price: 5` and `price: $5`; on macOS and Windows also `Button` and `button`). Rename one of them.
  - **A `CIRCI_SHARD` that isn't 1 to the total** stops `cypress run`. Count from 1.
  - **`circi-storybook upload` loads lazy images**, so stories that have them can show as changed: approve them once. It fails for a story whose images never finish loading, or with two different viewports of one name: fix or exclude the story, or rename a viewport.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Screenshots are uploaded however Vitest is run. Until now nothing was sent, with a green job and often no message, when `--reporter` was on the command line, when `reporters` was a string, when `circi()` was in a monorepo project's own config, or when projects with a root of their own inherited it. In a monorepo, projects whose plugins have the same `name` are one build and their screenshots are named from the root of the run (`packages/a/src/button.test.ts/primary`). Names in a single-root project don't change. If you worked around this with `new CirciReporter()` in `reporters`, that reporter still makes the build, also with `--reporter`, and the plugin puts the screenshots where it looks and empties that folder before the run. `wait` and `strict` come from the nearest place that sets them: the reporter, the project's `circi()`, then the root's, so an explicit `wait: false` in a project wins over the root's `wait: true`. A build that several projects share waits when one of them does.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Several browsers in one Vitest run (`instances: [{ browser: 'chromium' }, { browser: 'firefox' }]`) no longer overwrite each other's screenshots, which left a random mix of them in the build. The first browser keeps the names it had; the others' screenshots end with the browser (`primary@firefox`), or with the instance's name when the browser is the same, and **show up as added once**. Browsers count as sharing when they run at least one test file in common; projects that split the files between them keep their names. Runs with one browser don't change.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - **Changed defaults: `wait` now fails when it gets no result, and failed test runs no longer upload.**
  
  - With `wait` (`--wait` in `circi-storybook`), the run used to pass when the upload failed, when no screenshot was taken, and when CI had no `CIRCI_TOKEN` or `CIRCI_API_URL`. All of these now fail it, without `strict`. Jobs that get no secrets are still skipped, with a line that says so: a pull request from a fork, Dependabot, and on GitHub any run inside a fork. `workflow_run` and `pull_request_target` jobs do get secrets, so there a missing token fails. So does one in a GitLab branch pipeline of a fork, or on a branch that a protected variable isn't exposed to: GitLab doesn't say why it is missing. A team's repository that is itself a GitHub fork is skipped like any fork, so there a missing token only shows in the log. A run on your own machine without a token is skipped.
  - `@circi/vitest` and `@circi/cypress` upload nothing after a run with failed tests, or an interrupted one: the screenshots it didn't take showed up as removed, and on the default branch became the new baseline. Set `uploadOnFailure: true` for the old behavior (it stays on with `@circi/vitest`'s `local: true`). In a sharded run, re-run every shard once the tests are fixed.
  - Pull requests from forks are recognized on CircleCI, Buildkite and Jenkins too.

### Patch Changes

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - An upload that takes longer than its storage links are valid (15 minutes) asks for new links and goes on, instead of failing with a 403.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Uploads from a container job find their baseline again. When the checkout belongs to another user than the job's, git refuses to read it ("detected dubious ownership"), and the CLI took that for "Not inside a git repository" and compared with the newest build of the default branch. It now tells git to trust that one folder for its own commands (Git 2.38 or later), and a warning about missing history carries what git said.

- [#53](https://github.com/cir-ci/repo/pull/53) [`d7e643c`](https://github.com/cir-ci/repo/commit/d7e643cc99088f127e5b8cb3ea410a89969b56b4) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Each package now typechecks, tests and builds on its own, with its configs from three new config packages: `@circi/typescript-config` (one tsconfig per kind of package), `@circi/vitest-config` (one Vitest config per kind) and `@circi/tsdown-config` (one build config per built package). Turborepo caches every package's typecheck and tests separately, so a change reruns only the packages it touches and the ones that depend on them, and a release's version bumps no longer rerun the whole gate. Nothing in what the packages ship changes: the built output is byte for byte the same.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Retrying one shard of a finished build with different screenshots (a retried job on GitLab or Buildkite) now says why it can't work and what does: start a new pipeline with every shard.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A sharded job on GitHub Actions or CircleCI now says to re-run every shard after an approval or an error, not "re-run this job". There, re-running only the failed shards starts a new build that waits for the others until it times out.

## 0.4.1

### Patch Changes

- [#50](https://github.com/cir-ci/repo/pull/50) [`5629c5e`](https://github.com/cir-ci/repo/commit/5629c5efb7e0f69d56fecca8cf02db82a9fcd98a) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The CLI and the Vitest, Cypress and Storybook plugins are now under the MIT License instead of GPL-3.0-only, so they can be added to any project's dependencies without a license review. The CirCI server stays GPL-3.0-only.
  
  `@circi/cypress` now depends on `tar` instead of bundling a copy of it, like the other packages, so `tar`'s own license (Blue Oak Model License 1.0.0) comes with it and the package is smaller.

## 0.4.0

### Minor Changes

- [#35](https://github.com/cir-ci/repo/pull/35) [`ab6be07`](https://github.com/cir-ci/repo/commit/ab6be076a8559f5167443de59bd7d3df5140e28b) Thanks [@michaelhazan](https://github.com/michaelhazan)! - New `site` option on `circi()`: `site: true` also hosts Vitest's HTML report as a site named `vitest-report` (kind `vitest-report`), so reviewers can open the run's results next to the screenshots. The plugin adds Vitest's `html` reporter when `@vitest/ui` is installed, waits for it to finish writing, and uploads the report after the screenshots, from the first shard only. `site: { name, dir }` renames the site or hosts a folder of your own. Off by default.

- [#35](https://github.com/cir-ci/repo/pull/35) [`ab6be07`](https://github.com/cir-ci/repo/commit/ab6be076a8559f5167443de59bd7d3df5140e28b) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Screenshots are now written to `.circi/screenshots/vitest/<test file>/<name>.png` instead of `.circi/screenshots/<test file>/<name>.png`, so other tools can use their own folders next to it. The `dir` option is still the parent (default `.circi/screenshots`), and screenshot names in CirCI don't change. If you read the files yourself (a CI artifact path, say), point them at the `vitest` subfolder. A shard that has no screenshots still reports in, so a parallel build is no longer left waiting for it.

### Patch Changes

- [#30](https://github.com/cir-ci/repo/pull/30) [`2926511`](https://github.com/cir-ci/repo/commit/292651149f71b6deb4efd21a0e96aa9542cefebf) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The npm descriptions and keywords say what the packages are for: uploading screenshots to CirCI, the self-hosted visual regression testing server. `@circi/vitest`'s no longer mentions the screenshot helper removed in 0.3.0.

- [#34](https://github.com/cir-ci/repo/pull/34) [`3d7a9f9`](https://github.com/cir-ci/repo/commit/3d7a9f96ca6e11e1f251d77a3a3ab57a71b9b7a2) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Server-side test cleanup, with nothing to change in how the app or the packages behave: shared helpers for seeded builds and members, the mail fake, sign-in by email code, PNG builders, temp directories, the auth secret and fake timers; duplicated and wrapper-only tests removed (each assertion still has a test that covers it); fixed waits in the live-stream tests replaced by ordered marker events; one database per file in the triage tests; the CLI's slow spawned test kept only where the exit code matters. `@circi/vitest`'s slow plugin test (a real nested Vitest run in Chromium) now runs as its own `pnpm test:vitest` task, part of `pnpm gate`, instead of on the Node tests' critical path.

- [#35](https://github.com/cir-ci/repo/pull/35) [`ab6be07`](https://github.com/cir-ci/repo/commit/ab6be076a8559f5167443de59bd7d3df5140e28b) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Internal: the reporter's upload step, screenshot naming and shard parsing now come from `@circi/cli`, shared with `@circi/storybook`. Options, names, defaults, exit codes and exports (including `Shard`, `shardFromArgs`, `DEFAULT_DIR`, `STABILIZE_CSS`) are unchanged.

## 0.3.0

### Minor Changes

- [#3](https://github.com/cir-ci/repo/pull/3) [`41d98f7`](https://github.com/cir-ci/repo/commit/41d98f77bb7b724157373ad8e2fa6ef4d3733049) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Removed: `circiScreenshot` and `screenshotPath`, deprecated in 0.2.0. Use Vitest's `await expect(locator).toMatchScreenshot('name')` with the `circi()` plugin; see the migration section of the Vitest docs. `@circi/vitest/browser` still exports `settlePage`, `STABILIZE_CSS` and `DEFAULT_DIR`.

### Patch Changes

- [#3](https://github.com/cir-ci/repo/pull/3) [`41d98f7`](https://github.com/cir-ci/repo/commit/41d98f77bb7b724157373ad8e2fa6ef4d3733049) Thanks [@michaelhazan](https://github.com/michaelhazan)! - New exports: `parseShard` (reads `2/4` as the second of four jobs) and `errorLine` (the CLI's one-line text for an error). `upload` now asks the server for the project while it reads git, and `site upload` packs the site while it looks up the branch, so both start sending sooner. `--api-url` now names CIRCI_API_URL in `--help`, where it is read from when the flag is left out.
  
  `@circi/vitest`: the reporter uploads the screenshot folder as it is, instead of copying every screenshot to a temporary folder that was never deleted. A failed upload is reported with the CLI's error text, including its hints for the address and the token.

- [#3](https://github.com/cir-ci/repo/pull/3) [`41d98f7`](https://github.com/cir-ci/repo/commit/41d98f77bb7b724157373ad8e2fa6ef4d3733049) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Updated dependencies: commander 15.1.0 and tar 7.5.23.

## 0.2.0

### Minor Changes

- [`591d2e8`](https://github.com/cir-ci/repo/commit/591d2e817fd336fcacea72c1b3404bfe75dd3e15) Thanks [@michaelhazan](https://github.com/michaelhazan)! - New `circi()` Vitest plugin: tests keep Vitest's own `await expect(locator).toMatchScreenshot('name')` with no CirCI import. Add the plugin to `plugins` in `vitest.config.ts` and it registers the reporter and writes each screenshot to `.circi/screenshots/<test file>/<name>.png` for upload. The `local` option (default `false`) chooses who gates: `false` never compares or stores references on the machine running the tests, so a test never fails on pixels and CirCI is the gate; `true` also runs Vitest's normal comparison. The reporter's `clean` option empties the folder when the run starts, which the plugin turns on.
  
  Deprecated: `circiScreenshot` (a warning prints the first time it's called, and it's removed in the next minor release). See the migration section of the Vitest docs.
  
  Removed: the reporter's `collectToMatchScreenshot` option and the `collectToMatchScreenshot` export. `local: true` covers it.

## 0.1.0

### Minor Changes

- [`be08f90`](https://github.com/cir-ci/repo/commit/be08f909b84ec8bac7c0fdac6fc0b729b62bc910) Thanks [@michaelhazan](https://github.com/michaelhazan)! - First public release.
