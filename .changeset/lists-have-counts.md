---
'@circi/server': minor
'@circi/api': minor
'@circi/core': minor
'@circi/db': minor
---

The dashboard API can count what its lists hold: the builds of a list by status, author, branch or project, the builds of each saved view (up to 100), and, in the sidebar, the builds of each project that wait for a decision. Every group comes with the filter that lists its builds, for which the lists have two new filters, `state` and `without`. Only projects you may see are counted.
