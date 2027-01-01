---
'@circi/server': patch
'@circi/web': patch
---

Reviewing no longer stutters after you've opened several large builds. The copy of your data kept in the browser is saved piece by piece: only what changed is written, not everything each time.
