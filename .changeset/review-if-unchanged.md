---
'@circi/server': patch
'@circi/services': patch
'@circi/db': patch
'@circi/core': patch
'@circi/api': patch
---

A decision can say what the reviewer saw: which comparison of each screenshot, and the decision it had. Screenshots that were compared again or decided by someone else in the meantime are then left as they are, and the answer lists them with the reason. The same goes for approving a build without changes. Requests that don't say it work as before. Undo no longer reopens review requests of a build that someone else has since decided.
