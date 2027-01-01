---
'@circi/server': patch
'@circi/web': patch
---

Approving or rejecting several builds at once works when some of them can't be reviewed, like one that's still processing or has no changes. Those are left out, and the bar and the toast say how many. Before, one such build made the server refuse them all.
