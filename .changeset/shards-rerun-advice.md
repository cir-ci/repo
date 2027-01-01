---
'@circi/cli': patch
'@circi/vitest': patch
'@circi/cypress': patch
'@circi/storybook': patch
---

A sharded job on GitHub Actions or CircleCI now says to re-run every shard after an approval or an error, not "re-run this job". There, re-running only the failed shards starts a new build that waits for the others until it times out.
