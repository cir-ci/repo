---
'@circi/api': patch
'@circi/core': patch
'@circi/db': patch
'@circi/integrations': patch
'@circi/services': patch
'@circi/server': patch
---

A build that failed because its upload never finished can no longer be re-run, from the dashboard or with `/circi rerun`. Comparing it used to report the screenshots of the missing shards as removed, and on the default branch that partial build could become the new baseline. CirCI now says to run the CI job again instead.
