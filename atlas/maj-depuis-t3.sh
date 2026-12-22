#!/usr/bin/env bash
# [Atlas] A0 : fait entrer une version publiée de T3 Code dans main (fusion, jamais de réécriture). Voir ATLAS.md.
# Tout se passe dans un worktree à part (~/.t3/worktrees/atlas/maj-t3) : ATLAS T3 tourne depuis le checkout principal,
# on n'y installe ni n'y compile rien. Le lanceur copie la base, réinstalle et compile au prochain lancement.
#   atlas/maj-depuis-t3.sh             fusionne la dernière version stable de T3 (tag vX.Y.Z) dans le worktree
#   atlas/maj-depuis-t3.sh <ref>       une version précise ; plusieurs à la suite = relancer avec la suivante
#   atlas/maj-depuis-t3.sh --finir     après résolution des conflits : termine la fusion, installe, vérifie
#   atlas/maj-depuis-t3.sh --integrer  après l'essai : avance main jusqu'au worktree et pousse
# Codes de sortie : 0 fait ou déjà à jour, 2 conflits à résoudre, 1 erreur.
set -euo pipefail
principal=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
wt="$HOME/.t3/worktrees/atlas/maj-t3"
branche=atlas/maj-t3
# Le vp installé (comme le lanceur) : dans une session lancée par ATLAS T3, le PATH donne celui du checkout principal, d'une autre version.
vp=${VP:-$LOCALAPPDATA/vite-plus/bin/vp.exe}; [ -x "$vp" ] || vp=vp

finir() {
  cd "$wt"
  local pending cible; pending=$(git rev-parse --absolute-git-dir)/atlas-maj-cible; cible=$(cat "$pending")
  if git diff --name-only --diff-filter=U | grep -q .; then
    echo "Conflits non résolus dans $wt :"; git diff --name-only --diff-filter=U; exit 2
  fi
  echo "$cible" > atlas/base-t3.txt
  # Les dépendances de T3 ont pu changer ; le lockfile reste exactement le leur.
  "$vp" i >/dev/null 2>&1 || { echo "vp i a échoué (relancer dans $wt : vp i)"; exit 1; }
  git checkout -q -- pnpm-lock.yaml 2>/dev/null || true
  git add -A
  # T3 contrôle chaque commit (vp staged : format, lint, knip) ; jamais --no-verify.
  git -c core.editor=true commit --no-edit -q || { echo "Commit refusé par le contrôle de T3 : corriger dans $wt, puis relancer --finir."; exit 1; }
  rm -f "$pending"
  bash atlas/verifier.sh || { echo "Vérifications en échec dans $wt : corriger, ou abandonner (ATLAS.md, « Revenir en arrière »)."; exit 1; }
  echo "Fusion de $cible faite et vérifiée dans $wt. Version suivante : relancer avec son tag ; sinon essai, puis --integrer."
}

integrer() {
  [ ! -f "$(git -C "$wt" rev-parse --absolute-git-dir)/atlas-maj-cible" ] || { echo "Fusion pas terminée : --finir d'abord."; exit 1; }
  [ -z "$(git -C "$wt" status --porcelain)" ] || { echo "Le worktree $wt a des changements non commités."; exit 1; }
  cd "$principal"
  [ "$(git branch --show-current)" = main ] && [ -z "$(git status --porcelain)" ] || { echo "Checkout principal : se placer sur main, sans changements."; exit 1; }
  git pull -q --ff-only origin main
  git merge -q --ff-only "$branche" || { echo "main a bougé pendant la mise à jour : dans $wt, git merge main, bash atlas/verifier.sh, puis --integrer."; exit 1; }
  git push -q origin main
  echo "main repose sur T3 $(cat atlas/base-t3.txt) et est poussé. Fermer ATLAS T3 puis le relancer : le lanceur copie la base, réinstalle et compile."
}

case "${1:-}" in --finir) finir; exit 0 ;; --integrer) integrer; exit 0 ;; esac

cd "$principal"
[ "$(git branch --show-current)" = main ] || { echo "Le checkout principal doit être sur main."; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Le checkout principal a des changements non commités : les intégrer ou les ranger d'abord."; git status --short; exit 1; }
git config core.longpaths true
git remote get-url upstream >/dev/null 2>&1 || git remote add upstream https://github.com/pingdotgg/t3code.git
git pull -q --rebase origin main
git fetch -q upstream --tags

cible=${1:-$(git tag -l 'v[0-9]*' | grep -v -- '-' | sort -V | tail -1)}
git rev-parse -q --verify "$cible^{commit}" >/dev/null || { echo "Version introuvable : $cible"; exit 1; }

# Le worktree est gardé d'une mise à jour à l'autre (ses node_modules aussi) ; repris tel quel tant que
# sa fusion n'est pas dans main (versions enchaînées), sinon reparti de main.
git worktree prune
if [ ! -d "$wt" ]; then
  git worktree add -q -B "$branche" "$wt" main
elif git merge-base --is-ancestor "$branche" main; then
  [ -z "$(git -C "$wt" status --porcelain)" ] || { echo "Le worktree $wt a des changements non commités."; exit 1; }
  git -C "$wt" checkout -q -B "$branche" main
fi
if git merge-base --is-ancestor "$cible" "$branche"; then echo "Déjà à jour ($branche contient $cible)."; exit 0; fi

if [ "$(git rev-parse "$branche")" = "$(git rev-parse main)" ]; then
  sauvegarde="atlas-avant-maj-$(date +%Y%m%d-%H%M)"
  git tag "$sauvegarde" main && git push -q origin "$sauvegarde"
  echo "Sauvegarde : tag $sauvegarde."
fi

cd "$wt"
echo "Fusion de $cible ($(git rev-list --count HEAD.."$cible") commits de T3) dans $wt."
# Un tag garde son nom ; une branche (upstream/main) est figée en commit, sinon la base bougerait toute seule.
git show-ref -q --tags "$cible" || cible=$(git rev-parse "$cible^{commit}")
echo "$cible" > "$(git rev-parse --absolute-git-dir)/atlas-maj-cible"

if git merge --no-ff --no-commit -m "Mise à jour depuis T3 $cible" "$cible"; then finir; exit 0; fi
# Le lockfile suit toujours T3 : on prend le leur.
if git diff --name-only --diff-filter=U | grep -qx pnpm-lock.yaml; then git checkout --theirs pnpm-lock.yaml && git add pnpm-lock.yaml; fi
if git diff --name-only --diff-filter=U | grep -q .; then
  echo "Conflits à résoudre dans $wt (rerere a déjà appliqué les résolutions connues) :"
  git diff --name-only --diff-filter=U
  echo "Résoudre avec ATLAS.md (le « pourquoi » de chaque [Atlas] Ax), puis : bash atlas/maj-depuis-t3.sh --finir"
  exit 2
fi
finir
