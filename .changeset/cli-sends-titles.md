---
'@circi/cli': minor
'@circi/vitest': minor
'@circi/cypress': minor
'@circi/storybook': minor
---

Uploads send the pull request's title, where the CI knows it (GitHub, Gitea, GitLab and Jenkins), and the first line of the commit's message, so builds are easy to tell apart in the dashboard. Older servers ignore them.
