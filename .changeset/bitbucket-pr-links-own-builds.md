---
'@circi/db': patch
'@circi/integrations': patch
'@circi/services': patch
'@circi/server': patch
---

Bitbucket: opening a pull request from the default branch, or from a fork's branch of the same name, no longer claims that branch's builds. It gave every past build the pull request's number and author, dismissed their review requests when it closed, and stopped new ones from being approved automatically. A pull request now gets the builds of its newest commit, plus the last week's builds of its source branch.
