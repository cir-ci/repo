---
'@circi/cli': minor
'@circi/vitest': minor
'@circi/cypress': minor
'@circi/storybook': minor
---

**Changed defaults: `wait` now fails when it gets no result, and failed test runs no longer upload.**

- With `wait` (`--wait` in `circi-storybook`), the run used to pass when the upload failed, when no screenshot was taken, and when CI had no `CIRCI_TOKEN` or `CIRCI_API_URL`. All of these now fail it, without `strict`. Jobs that get no secrets are still skipped, with a line that says so: a pull request from a fork, Dependabot, and on GitHub any run inside a fork. `workflow_run` and `pull_request_target` jobs do get secrets, so there a missing token fails. So does one in a GitLab branch pipeline of a fork, or on a branch that a protected variable isn't exposed to: GitLab doesn't say why it is missing. A team's repository that is itself a GitHub fork is skipped like any fork, so there a missing token only shows in the log. A run on your own machine without a token is skipped.
- `@circi/vitest` and `@circi/cypress` upload nothing after a run with failed tests, or an interrupted one: the screenshots it didn't take showed up as removed, and on the default branch became the new baseline. Set `uploadOnFailure: true` for the old behavior (it stays on with `@circi/vitest`'s `local: true`). In a sharded run, re-run every shard once the tests are fixed.
- Pull requests from forks are recognized on CircleCI, Buildkite and Jenkins too.
