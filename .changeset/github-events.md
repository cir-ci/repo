---
'@circi/cli': minor
'@circi/vitest': minor
'@circi/cypress': minor
'@circi/storybook': minor
---

On GitHub Actions, a build carries the commit, branch and pull request it is about:

- `workflow_run`: those of the run it follows, with a fork's branch as `owner:branch`.
- `issue_comment`, `issues`, `check_suite`, `repository_dispatch` and other events that run on the default branch's latest commit: the commit and branch that are checked out, and no branch when that is the default one. If such a job does screenshot the default branch, set `CIRCI_BRANCH`.
- `merge_group`: the pull request's number and the branch the queue merges into.
