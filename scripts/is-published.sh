#!/usr/bin/env bash
# Whether a version is on ghcr.io already: prints `true` or `false`. For the release workflow, which never builds a
# version twice. Only the registry's own "not found" is a no: a timeout, a 5xx or a refused sign-in fails, so that it
# can't pass for a version that was never published.
#
#   scripts/is-published.sh image ghcr.io/cir-ci/circi:0.2.1
#   scripts/is-published.sh chart ghcr.io/cir-ci/charts/circi:0.2.1
set -euo pipefail

kind=$1 ref=$2
case $kind in
  image) look=(docker buildx imagetools inspect "$ref") ;;
  chart) look=(helm show chart "oci://${ref%:*}" --version "${ref##*:}") ;;
  *) echo "Usage: is-published.sh image|chart <ref>" >&2 && exit 2 ;;
esac

for attempt in 1 2 3; do
  if out=$("${look[@]}" 2>&1); then
    echo true
    exit 0
  fi
  if [[ $out == *"$ref: not found"* ]]; then
    echo false
    exit 0
  fi
  [ "$attempt" = 3 ] || sleep 5
done
echo "::error::Couldn't tell whether $ref is published, so nothing was built: $out" >&2
exit 1
