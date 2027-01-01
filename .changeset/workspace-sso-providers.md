---
'@circi/auth': patch
'@circi/db': patch
'@circi/server': patch
---

Single sign-on through a workspace's own identity provider now always starts from the workspace, and an issuer's address must be https and pass the instance's address rules at every sign-in, not only when it is added.
