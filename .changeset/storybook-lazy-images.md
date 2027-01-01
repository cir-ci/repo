---
'@circi/storybook': patch
---

`circi-storybook upload` no longer hangs on a story with a lazy image below the viewport: lazy images are loaded before the screenshot, so they are in it. A story whose fonts or images never finish loading fails after `--story-timeout` seconds and is named, instead of keeping the job running until the CI stops it.
