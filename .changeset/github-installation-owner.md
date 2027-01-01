---
'@circi/db': minor
'@circi/integrations': minor
'@circi/services': minor
'@circi/server': minor
---

A GitHub App installation can now be connected to a workspace only by someone who administers it on GitHub, or by an instance admin. CirCI checks the GitHub account linked to the person's sign-in: it must be the account the App is installed on, or an admin of every repository the App was given (an organization's owners are). An installation with 500 repositories or more, or one GitHub takes too long to answer about, has to be connected by an instance admin. Someone who may not connect it comes back to the integrations page, which says why and what to do.

Installations that are connected already keep working, and a workspace's owners and admins can connect them again as before. If your instance has no GitHub sign-in, or uses GitHub Enterprise Server, an instance admin connects new installations: in the dashboard, as an owner or admin of the workspace, or with `circi admin github link` on the server.
