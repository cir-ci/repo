---
'@circi/auth': patch
'@circi/server': patch
---

The server answers only the `/api/auth` addresses that the dashboard and the sign-in flows use; every other one is not found. Signing in through GitHub, Google, GitLab or OpenID Connect goes through the provider's page and its callback. Nothing changes for people using the dashboard. A script that called another `/api/auth` address needs the matching `/api` route or the `circi admin` command instead.
