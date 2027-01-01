# @circi/core

## 0.1.0

### Minor Changes

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Every address people type in (a GitLab server, a Jira site, a workspace's identity provider, a webhook receiver, a browser's push service) is now called by the same rule: only at public addresses, checked each time the name is looked up, and redirects are not followed. An answer may be at most 10 MB and take at most 30 seconds; a webhook receiver keeps its own time limit, and only its status is read. If your GitLab or Jira address redirects to another one, connect it with the final address.
  
  **If one of them is on your private network:** list its host in the new setting `WEBHOOK_ALLOWED_PRIVATE_HOSTS`, for example `WEBHOOK_ALLOWED_PRIVATE_HOSTS=gitlab.corp.example,10.0.0.5`, and restart. A name listed there may have a private address; a loopback or link-local address has to be listed itself. A listed address may be called under any name that points to it. `WEBHOOK_ALLOW_PRIVATE_ADDRESSES=true` still allows every address, for all of these calls.
  
  CirCI names the connections it doesn't call in the server's log when it starts, marks them as needing attention with the host to add, and tells the workspace's owners and admins and the instance admins once. A workspace's sign-in settings show the reason for its single sign-on provider, which the API has as `needsAttention`. The Terraform module and the Helm chart take the setting as `allowed_private_hosts` under `webhooks`.

### Patch Changes

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A git host or storage that is down for a while no longer fails builds or leaves merge checks stale. Builds and merge checks are now retried for over an hour while the outage lasts, instead of about 30 seconds, so a build can stay "processing" for that long. CirCI also waits as long as a git host's `Retry-After` or rate limit asks, and looks every 5 minutes for merge checks that don't show their build's current state. The migration adds four columns without rewriting a table, and two small indexes: building the one on `snapshot_reviews` reads that table once, and reviews wait meanwhile.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A person's decision on a pull request now also counts for a new commit of it with the same screenshots: a merge queue's commit, a rebase, or a push that changes nothing to see. An approved pull request no longer needs another review in the queue, and a rejected one stays rejected. This holds only while each screenshot is compared with the same baseline and with the same result as the person saw, for re-runs of one commit too: when the baseline or the ignore regions changed, or someone rejected or took back a decision since, the build waits for a person.
  
  Changing, undoing or re-running a decision also reopens the builds that took it over, except those that did so before this release. Builds of the default branch are left as they are, and so is the baseline, because the change is already merged; the dashboard says so when you take the decision back, and the API's answer to a review lists them as `keptOnDefaultBranch`. Undoing the change gives those builds their decision back, as long as the first one still stands and its build was not run again since. Approving a build that took its approval over makes that approval your own.
  
  Automatic approvals of the default branch are no longer taken over, so a build of the same commit on another branch or tag, without a pull request, now waits for a review. A merge queue's build reports its check on its own commit; the pull request's comment and `/circi` commands stay with the pull request's own builds. For GitHub's merge queue this needs the CLI released alongside it, which sends the pull request's number.

- [#53](https://github.com/cir-ci/repo/pull/53) [`d7e643c`](https://github.com/cir-ci/repo/commit/d7e643cc99088f127e5b8cb3ea410a89969b56b4) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Each package now typechecks, tests and builds on its own, with its configs from three new config packages: `@circi/typescript-config` (one tsconfig per kind of package), `@circi/vitest-config` (one Vitest config per kind) and `@circi/tsdown-config` (one build config per built package). Turborepo caches every package's typecheck and tests separately, so a change reruns only the packages it touches and the ones that depend on them, and a release's version bumps no longer rerun the whole gate. Nothing in what the packages ship changes: the built output is byte for byte the same.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A build that failed because its upload never finished can no longer be re-run, from the dashboard or with `/circi rerun`. Comparing it used to report the screenshots of the missing shards as removed, and on the default branch that partial build could become the new baseline. CirCI now says to run the CI job again instead.

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - A workspace's picture address serves only a file that was stored as a picture, always as a PNG and with a sandboxing content security policy, like screenshots. Pictures you already uploaded keep working.

## 0.0.1

### Patch Changes

- [#40](https://github.com/cir-ci/repo/pull/40) [`a485d66`](https://github.com/cir-ci/repo/commit/a485d6669f5bd06c50305b180aee282952f45d91) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Push notifications no longer stop for everyone now and then. About 1 in 256 of the server's web push keys was read back as invalid, so the server made new keys and dropped every device's subscription, and people had to turn push on again. Keys made before this release keep working.
