---
'@circi/db': patch
'@circi/services': patch
'@circi/worker': patch
'@circi/server': patch
---

A build that finished no longer turns into a failed one when an old failure is recorded late, for example when its last shard arrived just as the upload timed out, or when the worker stopped right after completing it.
