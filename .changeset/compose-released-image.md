---
'@circi/server': minor
'@circi/config': patch
'@circi/e2e': patch
---

Docker Compose runs the released image, `ghcr.io/cir-ci/circi`, instead of building one from your checkout, so an update no longer installs unreleased code or compiles Rust on your server. The version is the release your checkout belongs to, or `CIRCI_VERSION` in `deploy/.env`.

To upgrade: `git fetch --tags`, check out the newest release's tag (`git checkout @circi/server@<version>`), then `docker compose up -d` in `deploy/`, with the same `-f` files as before. Don't run it from `main`, which can name an image that isn't published yet. Your data stays where it is, and `--build` is no longer needed. If you've been running a build of `main`, only move to a release that is at least as new: database migrations only go forward. If you changed CirCI's code or its Dockerfile, keep building it by adding `-f docker-compose.build.yml`.

With the Caddy overlay, Caddy is the released `ghcr.io/cir-ci/circi-caddy` too, at the same version, and is updated with the app. It has the Route53 module. **If you changed `deploy/caddy/Dockerfile`, for another DNS provider say, add `-f docker-compose.caddy-build.yml` after the Caddy overlay and keep `--build`**; without it you'd run the released Caddy, and the certificate of your sites domain couldn't be renewed. Your certificates stay in their volume either way.
