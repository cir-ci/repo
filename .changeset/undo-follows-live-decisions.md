---
'@circi/db': patch
'@circi/services': patch
'@circi/server': patch
---

Undoing a decision no longer turns a build green while a screenshot is still rejected. If someone else rejected another screenshot in the meantime, the build now stays rejected after the undo.
