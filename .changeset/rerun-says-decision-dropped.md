---
'@circi/db': patch
'@circi/integrations': patch
'@circi/services': patch
'@circi/server': patch
---

`/circi rerun` on builds that someone had already approved or rejected now replies that they need a new decision, and that a pull request in a merge queue has to be added to the queue again after that. Before, the queue's check just turned red.
