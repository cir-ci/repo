---
'@circi/server': patch
'@circi/web': patch
---

Triage no longer offers Re-run comparison for a build whose upload never finished, when the server says it can't run again. A build's activity now says that an automatic decision can come from an earlier build of the same pull request, not only of the same commit.
