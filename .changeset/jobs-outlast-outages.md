---
'@circi/core': patch
'@circi/db': patch
'@circi/integrations': patch
'@circi/services': patch
'@circi/worker': patch
'@circi/server': patch
---

A git host or storage that is down for a while no longer fails builds or leaves merge checks stale. Builds and merge checks are now retried for over an hour while the outage lasts, instead of about 30 seconds, so a build can stay "processing" for that long. CirCI also waits as long as a git host's `Retry-After` or rate limit asks, and looks every 5 minutes for merge checks that don't show their build's current state. The migration adds four columns without rewriting a table, and two small indexes: building the one on `snapshot_reviews` reads that table once, and reviews wait meanwhile.
