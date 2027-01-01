---
'@circi/cli': patch
'@circi/vitest': patch
'@circi/cypress': patch
'@circi/storybook': patch
---

Retrying one shard of a finished build with different screenshots (a retried job on GitLab or Buildkite) now says why it can't work and what does: start a new pipeline with every shard.
