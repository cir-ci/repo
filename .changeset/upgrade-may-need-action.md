---
'@circi/cli': minor
'@circi/vitest': minor
'@circi/cypress': minor
'@circi/storybook': minor
---

**Before you upgrade: what can turn a passing CI job red, and what to do.**

- **`wait` without a result fails**: the upload failed, no screenshot was taken, or CI has no `CIRCI_TOKEN` or `CIRCI_API_URL`. Fix the token, or drop `wait` in jobs that aren't meant to upload, such as GitLab branch pipelines in a fork or on unprotected branches with a protected variable.
- **A `wait` or `strict` in the root Vitest config** also holds for projects with a `circi()` of their own, and for a `new CirciReporter()` in `reporters`, that don't set it themselves. Set `wait: false` in those that aren't a gate. A CirciReporter given as a path or held in a class of your own beside `circi()` only adds its `wait` and `strict`: give its `name` and other options to `circi()`.
- **A root `circi()` that no project uses**, with `wait` or `strict`, fails the run, on Vitest 4 too. Add `extends: true` to the projects, or `circi()` to their own configs.
- **GitHub jobs that run on the default branch's latest commit without being about it** no longer count as builds of the default branch, so they aren't approved by default and the baseline doesn't move: `repository_dispatch`, `issue_comment`, `issues`, `label`, `milestone`, `discussion`, `discussion_comment`, `check_run`, `check_suite`, `status`, `page_build`, `gollum`, `watch`, `fork`, `public`, `delete`, `branch_protection_rule`, and a `workflow_run` that follows one of these. If such a job screenshots the default branch, set `CIRCI_BRANCH` to its name. `push`, `schedule` and `workflow_dispatch` don't change.
- **Vitest runs that silently sent nothing now upload** (`--reporter`, a string `reporters`, monorepo projects). Their first build has everything as added: approve it once.
- **Names in other scripts than Latin change once**, a Greek symbol in an English title included, and so do the names of every browser after the first in one Vitest run (`primary@firefox`). They show as added and removed: approve them once.
- **Two names for one file fail the run** in Vitest and Cypress (`price: 5` and `price: $5`; on macOS and Windows also `Button` and `button`). Rename one of them.
- **A `CIRCI_SHARD` that isn't 1 to the total** stops `cypress run`. Count from 1.
- **`circi-storybook upload` loads lazy images**, so stories that have them can show as changed: approve them once. It fails for a story whose images never finish loading, or with two different viewports of one name: fix or exclude the story, or rename a viewport.
