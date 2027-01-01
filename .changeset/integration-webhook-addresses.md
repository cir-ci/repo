---
'@circi/api': minor
'@circi/db': minor
'@circi/integrations': minor
'@circi/services': minor
'@circi/server': minor
---

Every GitLab and Bitbucket integration now has its own webhook address and its own random secret, and what arrives there counts for that integration's projects only.

**What to do after upgrading:** as an owner or admin, open each GitLab and Bitbucket integration's page in the workspace's settings, copy the webhook address and secret it shows, and put them on the webhook of every repository it lists as still to change. The Integrations page says how many are left. GitHub needs no change.

Until you do, webhooks with the old address and secret keep working. CirCI reads the pull request or comment they mention from GitLab or Bitbucket, with the integration's own token, and acts on what it finds there, so the token must be able to read pull requests and their comments, and a `/circi` command counts if its comment is at most 15 minutes old. A repository's first pull request or `/circi` command through the new address turns the old one off for that repository. In the API, the projects of an integration (`GET /api/workspaces/:workspace/integrations/:id/projects`) are marked `usesSharedWebhook` for owners and admins while they still report through the old address, and the list of integrations says how many have to change (`webhooksToChange`). If GitLab or Bitbucket can't be read for a delivery to the old address, CirCI answers 503, and the delivery can be sent again; if the host refuses because the token may not read it, the integration is marked as needing attention instead.

The database migration adds three empty columns and changes no existing data.
