#!/usr/bin/env bash
# Builds the site published on GitHub Pages (.github/workflows/pages.yml) into the folder $1:
# the latest release (the highest v* tag) at the root and the preview of main in
# preview-$PREVIEW_DIR/ (DEVELOPMENT.md › Preview of `main`).
#
# Run from the repository root, with its history and tags, dependencies installed (npm ci).
# Environment:
#   PREVIEW_DIR  the preview's secret folder name (letters, digits, - and _); empty: the release
#                alone, with a warning (the preview is never published at a guessable path)
#   PREVIEW_REF  the commit built as the preview (default: HEAD)
# The folder name is never printed.
set -euo pipefail

site=${1:?usage: build-site.sh <site folder>}
preview_dir=${PREVIEW_DIR:-}
preview_ref=${PREVIEW_REF:-HEAD}
root=$(pwd)
work=$(mktemp -d)
worktrees=()
cleanup() {
  for w in "${worktrees[@]}"; do git -C "$root" worktree remove --force "$w" || true; done
  rm -rf "$work"
}
trap cleanup EXIT

# Builds the game at <commit> into <out>, with the environment given after them (VAR=value…):
# in place when <commit> is the one checked out, else in a worktree of its own, with its own
# dependencies.
build() {
  local commit out dir
  commit=$(git rev-parse --verify "$1^{commit}")
  out=$2
  shift 2
  if [ "$commit" = "$(git rev-parse HEAD)" ]; then
    dir=$root
  else
    dir=$work/src-${#worktrees[@]}
    git worktree add --detach --quiet "$dir" "$commit"
    worktrees+=("$dir")
    (cd "$dir" && npm ci --no-audit --no-fund)
  fi
  (cd "$dir" && env "$@" npm run build)
  mkdir -p "$out"
  cp -R "$dir/packages/game/dist/." "$out/"
}

release=$(git tag --list 'v*' --sort=-v:refname | head -n 1)
if [ -z "$release" ]; then
  echo "::error::no v* tag: there is no release to publish"
  exit 1
fi

rm -rf "$site"
echo "Release $release at the root"
# the arcade mode (DEVELOPMENT.md › Arcade in the release): in the release only once
# ARCADE_IN_RELEASE is 1; the preview always has it (PREVIEW)
arcade=VITE_ARCADE=
if [ "${ARCADE_IN_RELEASE:-}" = 1 ]; then arcade=VITE_ARCADE=1; fi
# the cloud save (DEVELOPMENT.md › Cloud save on Google Drive): in the preview whenever its build
# variables are set; in the release only once CLOUD_IN_RELEASE is 1 (until Google has verified the
# app, its sign-in is not offered to every player)
if [ "${CLOUD_IN_RELEASE:-}" = 1 ]; then
  build "$release" "$site" VITE_STATS_KEY= "$arcade"
else
  build "$release" "$site" VITE_GOOGLE_CLIENT_ID= VITE_TOKEN_WORKER_URL= VITE_STATS_KEY= "$arcade"
  if [ -n "${VITE_TOKEN_WORKER_URL:-}" ] && grep -rqF "$VITE_TOKEN_WORKER_URL" "$site/assets"; then
    echo "::error::the release bundles the cloud save while CLOUD_IN_RELEASE is not 1"
    exit 1
  fi
fi
# the arcade's music: precached by the release's service worker only with the arcade mode
if [ "${ARCADE_IN_RELEASE:-}" != 1 ] && grep -qF 'Chasing-Villains' "$site/sw.js"; then
  echo "::error::the release precaches the arcade's music while ARCADE_IN_RELEASE is not 1"
  exit 1
fi
# the preview's Stats page: neither its page nor its key in the release
if [ -e "$site/stats.html" ]; then
  echo "::error::the release has a stats.html"
  exit 1
fi
if [ -n "${VITE_STATS_KEY:-}" ] && grep -rqF "$VITE_STATS_KEY" "$site/assets"; then
  echo "::error::the release bundles the stats key"
  exit 1
fi

if [ -z "$preview_dir" ]; then
  echo "::warning::The PREVIEW_DIR secret is not set: the release is published alone, without the preview of main (DEVELOPMENT.md › Preview of main)."
elif ! [[ $preview_dir =~ ^[A-Za-z0-9_-]+$ ]]; then
  echo "::warning::The PREVIEW_DIR secret holds characters other than letters, digits, - and _: the release is published alone, without the preview of main."
else
  sha=$(git rev-parse --short=7 "$preview_ref")
  echo "Preview of main ($sha) in its folder"
  out=$site/preview-$preview_dir
  build "$preview_ref" "$out" VITE_PREVIEW=1 "VITE_PREVIEW_SHA=$sha" "VITE_STATS_KEY=${VITE_STATS_KEY:-}"
  # what keeps the preview apart from the release: checked before anything is published
  fail() {
    echo "::error::$1"
    exit 1
  }
  grep -q 'name="robots" content="noindex, nofollow"' "$out/index.html" ||
    fail "the preview's index.html is not marked noindex"
  grep -qF '"name":"puzzleCave (preview)"' "$out/manifest.webmanifest" ||
    fail "the preview's manifest is not named puzzleCave (preview)"
  grep -rqF 'puzzlecave.preview.save.v1' "$out/assets" ||
    fail "the preview does not save under its own key"
  if [ -n "${VITE_STATS_KEY:-}" ]; then
    [ -f "$out/stats.html" ] || fail "the preview has no stats.html"
  else
    echo "::warning::The VITE_STATS_KEY secret is not set: the preview's Stats page cannot read the statistics."
  fi
  if grep -q 'name="robots"' "$site/index.html"; then fail "the release's index.html is marked noindex"; fi
  # the saved solutions: bundled in the preview (its author mode replays them), never in the release
  grep -rqF '# optimal (proven)' "$out/assets" ||
    fail "the preview does not bundle the saved solutions"
  if grep -rqF '# optimal (proven)' "$site/assets"; then fail "the release bundles the saved solutions"; fi
fi
