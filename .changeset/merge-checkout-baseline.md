---
'@circi/cli': minor
'@circi/vitest': minor
'@circi/cypress': minor
'@circi/storybook': minor
---

A pull request no longer shows other people's changes as its own. `actions/checkout` on `pull_request`, and GitLab's merged results pipelines and merge trains, check out the pull request merged into today's base branch, so its screenshots hold everything already merged there; they were compared with the older commit the branch forked from. They are now compared with the base commit it was merged into. A job that checks out the pull request's own head still compares with the fork point.

One case remains: when a `workflow_run` job uploads screenshots that a `pull_request` job took, it can't tell what that job had checked out and compares with the fork point. Check out the pull request's head in the job that takes them (`ref: ${{ github.event.pull_request.head.sha }}`).
