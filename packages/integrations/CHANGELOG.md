# @circi/integrations

## 0.2.0

### Minor Changes

- [#65](https://github.com/cir-ci/repo/pull/65) [`17ebde3`](https://github.com/cir-ci/repo/commit/17ebde32dcdd751b400f4f89bbf3b5e6c768b202) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Builds have a title: their pull request's, or else the first line of the commit's message. It comes from CI and from the git host's webhooks, and follows when the pull request is renamed. Searching and filtering builds finds it too. Builds made before this have none.
  
  The database gets an index to find a pull request's builds. Creating it takes well under a second for 100,000 builds; builds can't be added or changed in that moment.

## 0.1.0

### Minor Changes

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A GitHub App installation can now be connected to a workspace only by someone who administers it on GitHub, or by an instance admin. CirCI checks the GitHub account linked to the person's sign-in: it must be the account the App is installed on, or an admin of every repository the App was given (an organization's owners are). An installation with 500 repositories or more, or one GitHub takes too long to answer about, has to be connected by an instance admin. Someone who may not connect it comes back to the integrations page, which says why and what to do.
  
  Installations that are connected already keep working, and a workspace's owners and admins can connect them again as before. If your instance has no GitHub sign-in, or uses GitHub Enterprise Server, an instance admin connects new installations: in the dashboard, as an owner or admin of the workspace, or with `circi admin github link` on the server.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Every GitLab and Bitbucket integration now has its own webhook address and its own random secret, and what arrives there counts for that integration's projects only.
  
  **What to do after upgrading:** as an owner or admin, open each GitLab and Bitbucket integration's page in the workspace's settings, copy the webhook address and secret it shows, and put them on the webhook of every repository it lists as still to change. The Integrations page says how many are left. GitHub needs no change.
  
  Until you do, webhooks with the old address and secret keep working. CirCI reads the pull request or comment they mention from GitLab or Bitbucket, with the integration's own token, and acts on what it finds there, so the token must be able to read pull requests and their comments, and a `/circi` command counts if its comment is at most 15 minutes old. A repository's first pull request or `/circi` command through the new address turns the old one off for that repository. In the API, the projects of an integration (`GET /api/workspaces/:workspace/integrations/:id/projects`) are marked `usesSharedWebhook` for owners and admins while they still report through the old address, and the list of integrations says how many have to change (`webhooksToChange`). If GitLab or Bitbucket can't be read for a delivery to the old address, CirCI answers 503, and the delivery can be sent again; if the host refuses because the token may not read it, the integration is marked as needing attention instead.
  
  The database migration adds three empty columns and changes no existing data.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Every address people type in (a GitLab server, a Jira site, a workspace's identity provider, a webhook receiver, a browser's push service) is now called by the same rule: only at public addresses, checked each time the name is looked up, and redirects are not followed. An answer may be at most 10 MB and take at most 30 seconds; a webhook receiver keeps its own time limit, and only its status is read. If your GitLab or Jira address redirects to another one, connect it with the final address.
  
  **If one of them is on your private network:** list its host in the new setting `WEBHOOK_ALLOWED_PRIVATE_HOSTS`, for example `WEBHOOK_ALLOWED_PRIVATE_HOSTS=gitlab.corp.example,10.0.0.5`, and restart. A name listed there may have a private address; a loopback or link-local address has to be listed itself. A listed address may be called under any name that points to it. `WEBHOOK_ALLOW_PRIVATE_ADDRESSES=true` still allows every address, for all of these calls.
  
  CirCI names the connections it doesn't call in the server's log when it starts, marks them as needing attention with the host to add, and tells the workspace's owners and admins and the instance admins once. A workspace's sign-in settings show the reason for its single sign-on provider, which the API has as `needsAttention`. The Terraform module and the Helm chart take the setting as `allowed_private_hosts` under `webhooks`.

### Patch Changes

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Bitbucket: opening a pull request from the default branch, or from a fork's branch of the same name, no longer claims that branch's builds. It gave every past build the pull request's number and author, dismissed their review requests when it closed, and stopped new ones from being approved automatically. A pull request now gets the builds of its newest commit, plus the last week's builds of its source branch.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A git host or storage that is down for a while no longer fails builds or leaves merge checks stale. Builds and merge checks are now retried for over an hour while the outage lasts, instead of about 30 seconds, so a build can stay "processing" for that long. CirCI also waits as long as a git host's `Retry-After` or rate limit asks, and looks every 5 minutes for merge checks that don't show their build's current state. The migration adds four columns without rewriting a table, and two small indexes: building the one on `snapshot_reviews` reads that table once, and reviews wait meanwhile.

- [#53](https://github.com/cir-ci/repo/pull/53) [`d7e643c`](https://github.com/cir-ci/repo/commit/d7e643cc99088f127e5b8cb3ea410a89969b56b4) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Each package now typechecks, tests and builds on its own, with its configs from three new config packages: `@circi/typescript-config` (one tsconfig per kind of package), `@circi/vitest-config` (one Vitest config per kind) and `@circi/tsdown-config` (one build config per built package). Turborepo caches every package's typecheck and tests separately, so a change reruns only the packages it touches and the ones that depend on them, and a release's version bumps no longer rerun the whole gate. Nothing in what the packages ship changes: the built output is byte for byte the same.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A build that failed because its upload never finished can no longer be re-run, from the dashboard or with `/circi rerun`. Comparing it used to report the screenshots of the missing shards as removed, and on the default branch that partial build could become the new baseline. CirCI now says to run the CI job again instead.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - `/circi rerun` on builds that someone had already approved or rejected now replies that they need a new decision, and that a pull request in a merge queue has to be added to the queue again after that. Before, the queue's check just turned red.
