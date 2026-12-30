#!/bin/bash
# Test, package and release the version in manifest.json. See RELEASE.md.
#   scripts/release.sh            do it
#   scripts/release.sh --dry-run  test and package only; push nothing
set -euo pipefail
cd "$(dirname "$0")/.."

fail() { echo "✗ $1" >&2; exit 1; }
dry_run=false
case "${1:-}" in
  "") ;;
  --dry-run) dry_run=true ;;
  *) fail "Unknown option: $1" ;;
esac

echo "── Checking"
[ "$(git branch --show-current)" = main ] || fail "Switch to main first."
[ -z "$(git status --porcelain)" ] || fail "Commit or discard your changes first."
git fetch --quiet origin
git merge-base --is-ancestor origin/main HEAD || fail "main is behind GitHub. Run: git pull"

commit=$(git rev-parse HEAD)
version=$(node -p 'JSON.parse(require("fs").readFileSync("manifest.json", "utf8")).version')
grep -q "^### v$version " README.md || fail "README.md has no changelog entry for v$version."

if git rev-parse --verify --quiet origin/release >/dev/null; then
  git merge-base --is-ancestor origin/release HEAD || fail "The release branch has commits that aren't in main."
  released=$(git show origin/release:manifest.json | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).version')
  if [ "$released" = "$version" ] && [ "$(git rev-parse origin/release)" != "$commit" ]; then
    fail "v$version is already released. Raise the version in manifest.json."
  fi
fi

echo "── Packaging v$version"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
name="sidebar-v$version.zip"
# From the commit, not the folder, so stray local files can't get in
git archive --format=zip -o "$work/$name" "$commit" manifest.json background.js sidepanel icons
unzip -q "$work/$name" -d "$work/extension"

echo "── Testing the package"
node tests/run.mjs "$work/extension" || fail "Tests failed. Nothing was released."

if ! $dry_run; then
  echo "── Merging main into release and pushing"
  [ "$(git rev-parse HEAD)" = "$commit" ] || fail "main changed during the tests. Run this again."
  git push --atomic origin "$commit:refs/heads/main" "$commit:refs/heads/release"
  git branch --force release "$commit" >/dev/null
fi

mkdir -p dist
mv "$work/$name" "dist/$name"
echo
if $dry_run; then echo "✓ Dry run passed. Nothing was pushed."; else echo "✓ Released v$version (${commit:0:7})"; fi
echo "  Upload: $PWD/dist/$name"
