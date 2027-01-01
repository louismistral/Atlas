#!/usr/bin/env bash
# [Atlas] A0 : le contrôle à faire pendant qu'on travaille, aussi souvent qu'on veut : format, lint et types des fichiers
# changés depuis main, puis les tests des dossiers atlas/ touchés. Le tout (`verifier.sh`) se passe une fois, à la fin.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"
export PATH="$LOCALAPPDATA/vite-plus/bin:$PWD/node_modules/.bin:$PATH"
fichiers=$( (git diff --name-only --diff-filter=d "$(git merge-base main HEAD)"; git ls-files --others --exclude-standard) |
  grep -E '\.(tsx?|mjs|js|css|json|md)$' | sort -u)
[ -n "$fichiers" ] || { echo "Rien n'a changé depuis main."; exit 0; }
. atlas/leger.sh
code=0
effect-tsgo vp check --fix $fichiers || code=1
tests=$(echo "$fichiers" | grep -oE '^.*/atlas/[^/]+/' | sort -u | while read -r dossier; do
  git ls-files --cached --others --exclude-standard -- "$dossier" | grep -E '\.test\.tsx?$' | grep -v '\.browser\.test'
done | sort -u)
[ -z "$tests" ] || vp test run $tests || code=1
exit $code
