---
'@circi/db': patch
'@circi/services': patch
'@circi/worker': patch
'@circi/server': patch
---

A build can no longer stay "processing" for ever when the worker stops at the wrong moment. CirCI now looks for processing builds that no job is working on, fails them with the last error, and they can be re-run.
