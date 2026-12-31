---
'@circi/server': minor
'@circi/config': patch
'@circi/e2e': patch
---

Docker Compose runs the released image, `ghcr.io/cir-ci/circi`, instead of building one from your checkout, so an update no longer installs unreleased code or compiles Rust on your server. The version is the release your checkout belongs to, or `CIRCI_VERSION` in `deploy/.env`.

To upgrade: `git fetch --tags`, check out the newest release's tag (`git checkout @circi/server@<version>`), then `docker compose up -d` in `deploy/`, with the same `-f` files as before. Don't run it from `main`, which can name an image that isn't published yet. Your data stays where it is, and `--build` is no longer needed: the Caddy overlay rebuilds Caddy by itself on every `up`, on the newest Caddy 2, with your changes to `deploy/caddy/Dockerfile`. If you've been running a build of `main`, only move to a release that is at least as new: database migrations only go forward. If you changed CirCI's code or its Dockerfile, keep building it by adding `-f docker-compose.build.yml`.
