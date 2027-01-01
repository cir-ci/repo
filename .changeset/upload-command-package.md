---
'@circi/web': patch
'@circi/ui': patch
---

Every upload command the dashboard shows is now `npx @circi/cli`, the CLI's own package name. The old `npx circi` only worked with the CLI already installed; without it, npx looks for a different package called `circi`.
