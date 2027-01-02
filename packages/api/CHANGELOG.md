# @circi/api

## 0.3.0

### Minor Changes

- [#65](https://github.com/cir-ci/repo/pull/65) [`17ebde3`](https://github.com/cir-ci/repo/commit/17ebde32dcdd751b400f4f89bbf3b5e6c768b202) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Comparing a screenshot now also stores where it changed: a small grid and the boxes around the changed areas. It adds about 2% to the time of a comparison and under 1 KB per changed screenshot. Builds made before this have none.

- [#65](https://github.com/cir-ci/repo/pull/65) [`17ebde3`](https://github.com/cir-ci/repo/commit/17ebde32dcdd751b400f4f89bbf3b5e6c768b202) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Builds have a title: their pull request's, or else the first line of the commit's message. It comes from CI and from the git host's webhooks, and follows when the pull request is renamed. Searching and filtering builds finds it too. Builds made before this have none.
  
  The database gets an index to find a pull request's builds. Creating it takes well under a second for 100,000 builds; builds can't be added or changed in that moment.

- [#65](https://github.com/cir-ci/repo/pull/65) [`17ebde3`](https://github.com/cir-ci/repo/commit/17ebde32dcdd751b400f4f89bbf3b5e6c768b202) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The dashboard API can count what its lists hold: the builds of a list by status, author, branch or project, the builds of each saved view (up to 100), and, in the sidebar, the builds of each project that wait for a decision. Every group comes with the filter that lists its builds, for which the lists have two new filters, `state` and `without`. Only projects you may see are counted.

- [#65](https://github.com/cir-ci/repo/pull/65) [`17ebde3`](https://github.com/cir-ci/repo/commit/17ebde32dcdd751b400f4f89bbf3b5e6c768b202) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The dashboard API can list the triage queues of a whole workspace in one paged list, with counts by kind and project. Projects you don't belong to are in neither the list nor the counts.

### Patch Changes

- [#70](https://github.com/cir-ci/repo/pull/70) [`4ab2a52`](https://github.com/cir-ci/repo/commit/4ab2a52bfe72341e84bbe26094a4d2599c09bce2) Thanks [@michaelhazan](https://github.com/michaelhazan)! - The builds list and saved views understand the server's `state` and `without` filters (a build's state in one word, builds with no known author or no branch).

- [#72](https://github.com/cir-ci/repo/pull/72) [`41949bd`](https://github.com/cir-ci/repo/commit/41949bd5afdf0add871c0839187a1174c8085e74) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Someone who joined a workspace but is in none of its projects is told to ask for a project, not for a workspace.

- [#72](https://github.com/cir-ci/repo/pull/72) [`41949bd`](https://github.com/cir-ci/repo/commit/41949bd5afdf0add871c0839187a1174c8085e74) Thanks [@michaelhazan](https://github.com/michaelhazan)! - New design: on a build, only the newest decision shows a message, and on a wide window it covers nothing of the page. For half a minute, an earlier decision can be taken back on its screenshot, with Undo beside "Approved" or "Rejected". After Approve all, that also works for the rest once you decided one of them again, and an Undo that failed because the connection did can be tried again. Messages about something that failed or was left out stay.

- [#72](https://github.com/cir-ci/repo/pull/72) [`41949bd`](https://github.com/cir-ci/repo/commit/41949bd5afdf0add871c0839187a1174c8085e74) Thanks [@michaelhazan](https://github.com/michaelhazan)! - New design: a build that a newer one on its branch replaced says so, with a link to the newer one: a finished build of the same name and the same pull request. It can still be decided.

- [#71](https://github.com/cir-ci/repo/pull/71) [`340e6c8`](https://github.com/cir-ci/repo/commit/340e6c828932381d398316c27e7886174a7361ee) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A decision can say what the reviewer saw: which comparison of each screenshot, and the decision it had. Screenshots that were compared again or decided by someone else in the meantime are then left as they are, and the answer lists them with the reason. The same goes for approving a build without changes. Requests that don't say it work as before. Undo no longer reopens review requests of a build that someone else has since decided.

## 0.2.0

### Minor Changes

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Every GitLab and Bitbucket integration now has its own webhook address and its own random secret, and what arrives there counts for that integration's projects only.
  
  **What to do after upgrading:** as an owner or admin, open each GitLab and Bitbucket integration's page in the workspace's settings, copy the webhook address and secret it shows, and put them on the webhook of every repository it lists as still to change. The Integrations page says how many are left. GitHub needs no change.
  
  Until you do, webhooks with the old address and secret keep working. CirCI reads the pull request or comment they mention from GitLab or Bitbucket, with the integration's own token, and acts on what it finds there, so the token must be able to read pull requests and their comments, and a `/circi` command counts if its comment is at most 15 minutes old. A repository's first pull request or `/circi` command through the new address turns the old one off for that repository. In the API, the projects of an integration (`GET /api/workspaces/:workspace/integrations/:id/projects`) are marked `usesSharedWebhook` for owners and admins while they still report through the old address, and the list of integrations says how many have to change (`webhooksToChange`). If GitLab or Bitbucket can't be read for a delivery to the old address, CirCI answers 503, and the delivery can be sent again; if the host refuses because the token may not read it, the integration is marked as needing attention instead.
  
  The database migration adds three empty columns and changes no existing data.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Every address people type in (a GitLab server, a Jira site, a workspace's identity provider, a webhook receiver, a browser's push service) is now called by the same rule: only at public addresses, checked each time the name is looked up, and redirects are not followed. An answer may be at most 10 MB and take at most 30 seconds; a webhook receiver keeps its own time limit, and only its status is read. If your GitLab or Jira address redirects to another one, connect it with the final address.
  
  **If one of them is on your private network:** list its host in the new setting `WEBHOOK_ALLOWED_PRIVATE_HOSTS`, for example `WEBHOOK_ALLOWED_PRIVATE_HOSTS=gitlab.corp.example,10.0.0.5`, and restart. A name listed there may have a private address; a loopback or link-local address has to be listed itself. A listed address may be called under any name that points to it. `WEBHOOK_ALLOW_PRIVATE_ADDRESSES=true` still allows every address, for all of these calls.
  
  CirCI names the connections it doesn't call in the server's log when it starts, marks them as needing attention with the host to add, and tells the workspace's owners and admins and the instance admins once. A workspace's sign-in settings show the reason for its single sign-on provider, which the API has as `needsAttention`. The Terraform module and the Helm chart take the setting as `allowed_private_hosts` under `webhooks`.

### Patch Changes

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A person's decision on a pull request now also counts for a new commit of it with the same screenshots: a merge queue's commit, a rebase, or a push that changes nothing to see. An approved pull request no longer needs another review in the queue, and a rejected one stays rejected. This holds only while each screenshot is compared with the same baseline and with the same result as the person saw, for re-runs of one commit too: when the baseline or the ignore regions changed, or someone rejected or took back a decision since, the build waits for a person.
  
  Changing, undoing or re-running a decision also reopens the builds that took it over, except those that did so before this release. Builds of the default branch are left as they are, and so is the baseline, because the change is already merged; the dashboard says so when you take the decision back, and the API's answer to a review lists them as `keptOnDefaultBranch`. Undoing the change gives those builds their decision back, as long as the first one still stands and its build was not run again since. Approving a build that took its approval over makes that approval your own.
  
  Automatic approvals of the default branch are no longer taken over, so a build of the same commit on another branch or tag, without a pull request, now waits for a review. A merge queue's build reports its check on its own commit; the pull request's comment and `/circi` commands stay with the pull request's own builds. For GitHub's merge queue this needs the CLI released alongside it, which sends the pull request's number.

- [#53](https://github.com/cir-ci/repo/pull/53) [`d7e643c`](https://github.com/cir-ci/repo/commit/d7e643cc99088f127e5b8cb3ea410a89969b56b4) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Each package now typechecks, tests and builds on its own, with its configs from three new config packages: `@circi/typescript-config` (one tsconfig per kind of package), `@circi/vitest-config` (one Vitest config per kind) and `@circi/tsdown-config` (one build config per built package). Turborepo caches every package's typecheck and tests separately, so a change reruns only the packages it touches and the ones that depend on them, and a release's version bumps no longer rerun the whole gate. Nothing in what the packages ship changes: the built output is byte for byte the same.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A build that failed because its upload never finished can no longer be re-run, from the dashboard or with `/circi rerun`. Comparing it used to report the screenshots of the missing shards as removed, and on the default branch that partial build could become the new baseline. CirCI now says to run the CI job again instead.

## 0.1.0

### Minor Changes

- [#44](https://github.com/cir-ci/repo/pull/44) [`365fbaa`](https://github.com/cir-ci/repo/commit/365fbaa8e5857dc73cc2723504c0627377f7aa07) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Removed the Argos-compatible `/v2` API, which never worked with the real Argos SDKs (they reject CirCI's token format and localhost, and expect a different baseline reply). Upload with `circi upload`, the Vitest plugin or the Cypress plugin. A migration drops the unused `commit_ancestry` table (`builds.history_source` stays for one more release so a rolling deploy is safe), and builds that recorded `sdk` as their baseline source now show none. The Projects empty state no longer mentions Argos.
