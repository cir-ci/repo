---
'@circi/storybook': patch
---

`circi-storybook upload --build` starts on Windows: it runs the project's `storybook` with Node itself instead of through `npx.cmd`, which Node refuses to start.
