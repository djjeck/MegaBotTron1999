#!/bin/bash
# Runs the checks on Linux from a Windows checkout, under WSL: `wsl -e bash scripts/wsl-ci.sh`,
# from the repository's root; an npm script's name after it runs that one instead (default: ci).
#
# It copies this checkout (where the script lives, as WSL sees it under /mnt) into a Linux copy,
# ~/wsl-ci/<the checkout's folder name>, without its installed dependencies and build outputs,
# installs the dependencies there (`npm ci`) when the lockfile changed since the last install, and
# runs the script there. `ci` fixes nothing: fix the Windows checkout, then run it again.
#
# Needs Node 24 on WSL's PATH (the Dockerfile's version, as `.nvmrc` names its major), and rsync.
set -euo pipefail

src="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
dst="$HOME/wsl-ci/$(basename "$src")"

mkdir -p "$dst"
rsync -a --delete \
  --exclude node_modules --exclude dist --exclude coverage --exclude .vitest-cache \
  --exclude /.dev --exclude /data --exclude /secrets \
  "$src/" "$dst/"

cd "$dst"
if [ ! -f node_modules/.wsl-ci-installed ] || [ package-lock.json -nt node_modules/.wsl-ci-installed ]; then
  npm ci --no-audit --no-fund
  touch node_modules/.wsl-ci-installed
fi
npm run "${1:-ci}"
