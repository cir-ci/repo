---
'@circi/api': patch
'@circi/core': patch
'@circi/db': patch
'@circi/services': patch
'@circi/server': patch
---

A person's decision on a pull request now also counts for a new commit of it with the same screenshots: a merge queue's commit, a rebase, or a push that changes nothing to see. An approved pull request no longer needs another review in the queue, and a rejected one stays rejected. This holds only while each screenshot is compared with the same baseline and with the same result as the person saw, for re-runs of one commit too: when the baseline or the ignore regions changed, or someone rejected or took back a decision since, the build waits for a person.

Changing, undoing or re-running a decision also reopens the builds that took it over, except those that did so before this release. Builds of the default branch are left as they are, and so is the baseline, because the change is already merged; the dashboard says so when you take the decision back, and the API's answer to a review lists them as `keptOnDefaultBranch`. Undoing the change gives those builds their decision back, as long as the first one still stands and its build was not run again since. Approving a build that took its approval over makes that approval your own.

Automatic approvals of the default branch are no longer taken over, so a build of the same commit on another branch or tag, without a pull request, now waits for a review. A merge queue's build reports its check on its own commit; the pull request's comment and `/circi` commands stay with the pull request's own builds. For GitHub's merge queue this needs the CLI released alongside it, which sends the pull request's number.
