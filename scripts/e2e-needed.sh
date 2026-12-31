#!/usr/bin/env bash
# Whether a CircleCI pipeline needs the end-to-end jobs (`e2e` and `compose-smoke`): exits 0 when it does, 1 when it
# doesn't, and says why. main, the nightly run and the release pull request always do. Another branch does when it
# touches the server, the worker, storage, the packages built into their image, the CLI, deploy/, e2e/, the versions of
# the dependencies, or this CI. A change to the dashboard alone doesn't: main and the release pull request cover it.
# When in doubt (no main to compare with), it does.
#
#   scripts/e2e-needed.sh <branch>
set -uo pipefail

branch=$1
case $branch in
  main | changeset-release/main)
    echo "Always run on $branch."
    exit 0
    ;;
esac

if ! git fetch --quiet origin main || ! changed=$(git diff --name-only FETCH_HEAD...HEAD); then
  echo "Couldn't compare with main, so the end-to-end tests run."
  exit 0
fi

# The server's image is apps/server, apps/worker and the packages they import; the tests run the CLI against it.
paths='^(apps/(server|worker)/|packages/(api|auth|cli|config|core|db|diff|integrations|services|sites|storage|tsdown-config|vitest-config)/|deploy/|e2e/|\.circleci/|\.dockerignore$|package\.json$|pnpm-lock\.yaml$|pnpm-workspace\.yaml$|turbo\.json$|scripts/e2e-needed\.sh$)'
if touched=$(grep -E "$paths" <<< "$changed"); then
  echo "This branch changes what the end-to-end tests cover:"
  head -n 20 <<< "$touched"
  exit 0
fi
echo "Nothing the end-to-end tests cover has changed since main."
exit 1
