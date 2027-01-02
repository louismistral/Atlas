#!/usr/bin/env bash
# [Atlas] A0 : vérifications à passer avant d'intégrer une modification dans main et après chaque mise à jour.
#   bash atlas/verifier.sh            tout (marqueurs, types, tests Atlas, compilation)
#   bash atlas/verifier.sh --rapide   marqueurs et tests Atlas seulement
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"
# Le vp installé (comme le lanceur) : dans une session lancée par Atlas, le PATH donne celui du checkout principal, d'une autre version.
vp=${VP:-$LOCALAPPDATA/vite-plus/bin/vp.exe}; [ -x "$vp" ] || vp=vp
export PATH="$LOCALAPPDATA/vite-plus/bin:$PWD/node_modules/.bin:$PATH"
. atlas/leger.sh
echec=0; ko() { echo "ÉCHEC : $*"; echec=1; }

# 1. Chaque marqueur [Atlas] Ax a sa ligne dans le registre, et chaque ligne « en place » a au moins un marqueur.
marq=$(git grep -hoE '\[Atlas\] A[0-9]+' -- . ':!ATLAS.md' ':!.repos' | grep -oE 'A[0-9]+' | sort -u)
for id in $marq; do grep -qE "^\| *$id *\|" ATLAS.md || ko "marqueur $id sans ligne dans ATLAS.md"; done
for id in $(grep -E '^\| *A[0-9]+ *\|.*\| *en place *\|' ATLAS.md | grep -oE '^\| *A[0-9]+' | grep -oE 'A[0-9]+'); do
  echo "$marq" | grep -qx "$id" || ko "$id est « en place » dans ATLAS.md mais aucun marqueur [Atlas] $id dans le code"
done

# 2. Tout fichier de T3 modifié par nous porte un marqueur ; le lockfile reste celui de T3.
#    Sauf la liste des adresses, réécrite par T3 depuis `routes/` (en conflit : garder la sienne, elle se refait).
base=$(cat atlas/base-t3.txt)
if git rev-parse -q --verify "$base^{commit}" >/dev/null; then
  for f in $(git diff --name-only "$base" -- . ':!ATLAS.md' ':!**/atlas/**' ':!atlas/**' ':!apps/web/src/routeTree.gen.ts'); do
    [ -f "$f" ] || continue
    [ "$f" = pnpm-lock.yaml ] && { ko "pnpm-lock.yaml diffère de T3 (git checkout $base -- pnpm-lock.yaml, sauf dépendance ajoutée par nous et notée dans ATLAS.md)"; continue; }
    # Un JSON n'a pas de commentaire : il passe si chaque ligne changée nomme atlas (ex. l'export `./atlas` des contrats).
    case "$f" in *.json) git diff "$base" -- "$f" | grep -E '^[-+][^-+]' | grep -viq atlas || continue ;; esac
    grep -q '\[Atlas\]' "$f" || ko "$f (fichier de T3) modifié sans marqueur [Atlas] Ax"
  done
else
  echo "Attention : base T3 $base introuvable (git fetch upstream --tags), contrôle 2 sauté."
fi

# 3. Tests Atlas (fichiers *.test.ts(x) dans nos dossiers atlas/).
tests=$(git ls-files | grep -E '(^|/)atlas/.*\.test\.tsx?$' || true)
if [ -n "$tests" ]; then "$vp" test run $tests || ko "tests Atlas"; fi

# 4. Types et compilation de l'app de bureau.
if [ "${1:-}" != "--rapide" ]; then
  # Sorties gardées dans .git pour lire la cause d'un échec.
  journal=$(git rev-parse --absolute-git-dir)
  # Depuis T3 0.1.16, les types passent par `vp run check` (format, lint, types, diagnostics Effect). Lancé sans le
  # contrôle du site de T3 (environ 45 s), qu'Atlas ne touche pas.
  # Format et types sur tout le dépôt (un contrat changé peut casser ailleurs) ; les règles de style, qui ne regardent
  # qu'un fichier à la fois et prennent 9 Go, sur les fichiers changés seulement.
  effect-tsgo vp check --no-lint >"$journal/atlas-typecheck.log" 2>&1 || ko "types (journal : $journal/atlas-typecheck.log)"
  changes=$(git diff --name-only --diff-filter=d "$(git merge-base main HEAD)" | grep -E '\.(tsx?|mjs|js)$')
  [ -z "$changes" ] || effect-tsgo vp check $changes >"$journal/atlas-style.log" 2>&1 || ko "style (journal : $journal/atlas-style.log)"
  if ! git diff --quiet "$base" -- apps/marketing 2>/dev/null; then
    "$vp" run --filter @t3tools/marketing typecheck >"$journal/atlas-site.log" 2>&1 || ko "types du site (journal : $journal/atlas-site.log)"
  fi
  # Ce qu'on compile : un arbre git, modifications et fichiers nouveaux compris, écrit sans toucher à l'index.
  contenu() {
    local index; index=$(mktemp -u); cp "$(git rev-parse --git-path index)" "$index"
    GIT_INDEX_FILE=$index git add -A && GIT_INDEX_FILE=$index git write-tree
    rm -f "$index"
  }
  rm -f "$journal/atlas-compile"
  avant=$(contenu)
  "$vp" run build:desktop >"$journal/atlas-build-verif.log" 2>&1 || ko "compilation (journal : $journal/atlas-build-verif.log)"
  # Le lanceur reprend cette compilation quand `main` a le même contenu, au lieu de la refaire devant Louis. Un fichier
  # corrigé entre-temps n'y est peut-être pas : elle ne se reprend pas.
  if [ $echec = 0 ] && [ -n "$avant" ] && [ "$(contenu)" = "$avant" ]; then
    echo "$avant" >"$journal/atlas-compile"
  fi
fi

[ $echec = 0 ] && echo "Vérifications OK." || exit 1
