---
'@circi/cli': minor
'@circi/vitest': minor
'@circi/cypress': minor
'@circi/storybook': minor
---

**Changed default:** in a sharded build, the time `wait` allows for the result (`--timeout`, 10 minutes) counts from when every shard has uploaded, not from this shard's own upload, so a slow or queued shard no longer fails the others. A job waits up to 30 minutes for the other shards (or `--timeout`, if that is longer) and then says that they are what is missing.
