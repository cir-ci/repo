---
'@circi/web': patch
'@circi/ui': patch
'@circi/server': patch
'@circi/services': patch
'@circi/db': patch
'@circi/api': patch
---

New design: on a build, only the newest decision shows a message, and on a wide window it covers nothing of the page. For half a minute, an earlier decision can be taken back on its screenshot, with Undo beside "Approved" or "Rejected". After Approve all, that also works for the rest once you decided one of them again, and an Undo that failed because the connection did can be tried again. Messages about something that failed or was left out stay.
