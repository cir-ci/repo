---
'@circi/server': minor
'@circi/api': minor
'@circi/core': minor
'@circi/db': minor
'@circi/services': minor
'@circi/integrations': minor
---

Builds have a title: their pull request's, or else the first line of the commit's message. It comes from CI and from the git host's webhooks, and follows when the pull request is renamed. Searching and filtering builds finds it too. Builds made before this have none.

The database gets an index to find a pull request's builds. Creating it takes well under a second for 100,000 builds; builds can't be added or changed in that moment.
