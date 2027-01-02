---
'@circi/server': patch
'@circi/web': patch
---

After an update with several servers, a browser could stay on the start screen after every reload. The server now answers a file it doesn't have with a 404 instead of the page, and a browser that kept such an answer repairs itself.
