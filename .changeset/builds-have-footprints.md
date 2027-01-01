---
'@circi/server': minor
'@circi/api': minor
'@circi/db': minor
'@circi/diff': minor
'@circi/services': minor
---

Comparing a screenshot now also stores where it changed: a small grid and the boxes around the changed areas. It adds about 2% to the time of a comparison and under 1 KB per changed screenshot. Builds made before this have none.
