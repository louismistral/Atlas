#!/usr/bin/env bash
# [Atlas] A0 : donne un worktree prêt pour une fonction, en reprenant un atelier libre et ses dépendances déjà installées.
#   bash atlas/atelier.sh A43-nom      affiche son dossier ; branche atlas/A43-nom, partie de main
# Un atelier est libre quand il n'est sur aucune branche et n'a rien de modifié.
# Travail intégré : `git switch --detach main` dedans, puis supprimer la branche. L'atelier reste.
set -euo pipefail
nom=${1:?"nom de la branche, par exemple A43-nom"}
cd "$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
racine=$HOME/.t3/worktrees/atlas
vp=${VP:-$LOCALAPPDATA/vite-plus/bin/vp.exe}
for n in 1 2 3 4 5 6; do
  atelier=$racine/atelier-$n
  sur=$(git -C "$atelier" symbolic-ref -q --short HEAD 2>/dev/null || true)
  if [ ! -e "$atelier" ]; then
    git worktree add -q --detach "$atelier" main
  elif [ "$sur" != "atlas/$nom" ] && { [ -n "$sur" ] || [ -n "$(git -C "$atelier" status --porcelain)" ]; }; then
    continue
  fi
  # Déjà dessus : une installation coupée en route, qu'on finit.
  [ "$sur" = "atlas/$nom" ] || git -C "$atelier" switch -q -c "atlas/$nom" main || { echo "La branche atlas/$nom existe déjà."; exit 1; }
  cle=$(git hash-object "$atelier/pnpm-lock.yaml")
  temoin=$(git -C "$atelier" rev-parse --absolute-git-dir)/atlas-install
  if [ "$(cat "$temoin" 2>/dev/null)" != "$cle" ]; then
    . "$atelier/atlas/leger.sh"
    (cd "$atelier" && "$vp" i >"$temoin.log" 2>&1) || { tail -20 "$temoin.log"; exit 1; }
    git -C "$atelier" checkout -q -- pnpm-lock.yaml
    echo "$cle" >"$temoin"
  fi
  echo "$atelier"
  exit 0
done
echo "Six ateliers occupés : en libérer un."; exit 1
