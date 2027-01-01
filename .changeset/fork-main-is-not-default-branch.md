---
'@circi/db': patch
'@circi/server': patch
---

A pull request from a fork's `main` no longer counts as a build of the project's default branch, so an unmerged one can't become a baseline. Its branch shows as `fork:main`. This needs a CLI that sends `fromFork` when it creates the build, as the one released alongside it does.
