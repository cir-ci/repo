---
'@circi/db': patch
'@circi/services': patch
'@circi/worker': patch
'@circi/server': patch
---

A commit no longer gets several CirCI checks when the pull request comment fails after the check was created. The extra checks never updated, and their Approve and Reject buttons did nothing. Reporting to a git host also no longer holds a database connection while it waits for an answer, and builds of one project waiting their turn don't take up worker lanes.
