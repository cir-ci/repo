# @circi/config

## 0.1.0

### Minor Changes

- [#63](https://github.com/cir-ci/repo/pull/63) [`7bcbb11`](https://github.com/cir-ci/repo/commit/7bcbb1181030e53e3e923f0180b33f462a94a873) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Every address people type in (a GitLab server, a Jira site, a workspace's identity provider, a webhook receiver, a browser's push service) is now called by the same rule: only at public addresses, checked each time the name is looked up, and redirects are not followed. An answer may be at most 10 MB and take at most 30 seconds; a webhook receiver keeps its own time limit, and only its status is read. If your GitLab or Jira address redirects to another one, connect it with the final address.
  
  **If one of them is on your private network:** list its host in the new setting `WEBHOOK_ALLOWED_PRIVATE_HOSTS`, for example `WEBHOOK_ALLOWED_PRIVATE_HOSTS=gitlab.corp.example,10.0.0.5`, and restart. A name listed there may have a private address; a loopback or link-local address has to be listed itself. A listed address may be called under any name that points to it. `WEBHOOK_ALLOW_PRIVATE_ADDRESSES=true` still allows every address, for all of these calls.
  
  CirCI names the connections it doesn't call in the server's log when it starts, marks them as needing attention with the host to add, and tells the workspace's owners and admins and the instance admins once. A workspace's sign-in settings show the reason for its single sign-on provider, which the API has as `needsAttention`. The Terraform module and the Helm chart take the setting as `allowed_private_hosts` under `webhooks`.

### Patch Changes

- [#61](https://github.com/cir-ci/repo/pull/61) [`0b5932e`](https://github.com/cir-ci/repo/commit/0b5932ea2cd6f509c2281c3105e7e4f477e296f9) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Docker Compose runs the released image, `ghcr.io/cir-ci/circi`, instead of building one from your checkout, so an update no longer installs unreleased code or compiles Rust on your server. The version is the release your checkout belongs to, or `CIRCI_VERSION` in `deploy/.env`.
  
  To upgrade: `git fetch --tags`, check out the newest release's tag (`git checkout @circi/server@<version>`), then `docker compose up -d` in `deploy/`, with the same `-f` files as before. Don't run it from `main`, which can name an image that isn't published yet. Your data stays where it is, and `--build` is no longer needed. If you've been running a build of `main`, only move to a release that is at least as new: database migrations only go forward. If you changed CirCI's code or its Dockerfile, keep building it by adding `-f docker-compose.build.yml`.
  
  With the Caddy overlay, Caddy is the released `ghcr.io/cir-ci/circi-caddy` too, at the same version, and is updated with the app. It has the Route53 module. **If you changed `deploy/caddy/Dockerfile`, for another DNS provider say, add `-f docker-compose.caddy-build.yml` after the Caddy overlay and keep `--build`**; without it you'd run the released Caddy, and the certificate of your sites domain couldn't be renewed. Your certificates stay in their volume either way.

- [#53](https://github.com/cir-ci/repo/pull/53) [`d7e643c`](https://github.com/cir-ci/repo/commit/d7e643cc99088f127e5b8cb3ea410a89969b56b4) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Each package now typechecks, tests and builds on its own, with its configs from three new config packages: `@circi/typescript-config` (one tsconfig per kind of package), `@circi/vitest-config` (one Vitest config per kind) and `@circi/tsdown-config` (one build config per built package). Turborepo caches every package's typecheck and tests separately, so a change reruns only the packages it touches and the ones that depend on them, and a release's version bumps no longer rerun the whole gate. Nothing in what the packages ship changes: the built output is byte for byte the same.

- [#62](https://github.com/cir-ci/repo/pull/62) [`9a61a9f`](https://github.com/cir-ci/repo/commit/9a61a9f08186895e00445162f27b0963256d3af6) Thanks [@michaelhazan](https://github.com/michaelhazan)! - Dependency updates come from Renovate's hosted app, and CI builds a fork's pull request only after a maintainer approves its commit.
