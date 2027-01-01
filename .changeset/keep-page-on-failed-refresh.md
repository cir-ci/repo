---
'@circi/server': patch
'@circi/web': patch
---

A page that's already open stays when a refresh in the background fails, for example while the server restarts during an upgrade. It says "Couldn't refresh. This may be out of date." with Try again, instead of replacing the page with an error. If you've lost access, the page still goes.
