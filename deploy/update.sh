#!/usr/bin/env bash
# Rebuilds the API when the deployed branch moves on GitHub. Run by peel-update.timer.
set -euo pipefail
cd "$(dirname "$0")/.."
branch="${PEEL_BRANCH:-main}"

git fetch --quiet origin "$branch"
target="$(git rev-parse FETCH_HEAD)"
deployed="$(cat .deployed 2>/dev/null || true)"
[ "$target" = "$deployed" ] && [ "${1:-}" != "--force" ] && exit 0

git checkout --quiet --detach "$target"
docker compose -f deploy/compose.yml up -d --build --wait
docker image prune -f >/dev/null
echo "$target" > .deployed
echo "Deployed $target"
