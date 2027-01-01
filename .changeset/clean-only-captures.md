---
'@circi/cli': minor
'@circi/vitest': minor
'@circi/cypress': minor
'@circi/storybook': minor
---

Emptying the capture folder before a run removes only CirCI's own captures. With a custom `dir`, the folder inside it (`<dir>/vitest`, `<dir>/cypress`, `<dir>/storybook`) used to be deleted whole, with any files of yours in it. Images of yours that stay there are uploaded as screenshots, with a line in the log that counts them, so give `dir` a folder of its own. `@circi/vitest` keeps a list of its captures there, `.circi-captures.json`. Runs at the same time in one checkout each need their own `dir`.
