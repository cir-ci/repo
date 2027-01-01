---
'@circi/cli': patch
'@circi/vitest': patch
'@circi/cypress': patch
'@circi/storybook': patch
---

An upload that takes longer than its storage links are valid (15 minutes) asks for new links and goes on, instead of failing with a 403.
