#!/usr/bin/env bash
# [Atlas] A0 : montre l'interface de ce worktree dans l'Atlas ouvert, sans le fermer. Voir ATLAS.md, « Itérer dans l'Atlas ouvert ».
#   bash atlas/apercu.sh [<dossier de l'interface>]     (le dossier : pour un essai ailleurs)
# La fenêtre ne change qu'au rechargement (Ctrl+R) : Atlas relit alors son interface sur le disque.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
principal=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
cible=${1:-$principal/apps/server/dist/client}
[ -f "$cible/index.html" ] || { echo "Pas d'interface dans $cible"; exit 1; }
vp=${VP:-$LOCALAPPDATA/vite-plus/bin/vp.exe}
sortie=$PWD/node_modules/.cache/atlas-apercu
journal=$(git rev-parse --absolute-git-dir)/atlas-apercu.log

. atlas/leger.sh
(cd apps/web && "$vp" build --config ../../atlas/vite-apercu.config.ts --outDir "$(cygpath -m "$sortie")") >"$journal" 2>&1 ||
  { tail -20 "$journal"; echo "ÉCHEC, rien n'a changé dans Atlas (journal : $journal)"; exit 1; }

# Le prochain lancement recompile proprement, même si l'aperçu n'est jamais intégré.
[ -n "${1:-}" ] || rm -f "$(git -C "$principal" rev-parse --absolute-git-dir)/atlas-build-stamp"
# Les fichiers portent l'empreinte de leur contenu : les nouveaux s'ajoutent, ceux de la fenêtre ouverte restent.
# index.html en dernier, d'un coup : un rechargement au milieu montre l'ancienne interface, entière.
cp -rn "$sortie/assets/." "$cible/assets/"
cp "$sortie/index.html" "$cible/index.html.apercu"
mv -f "$cible/index.html.apercu" "$cible/index.html"

if ! git diff --quiet main -- apps/server/src apps/desktop/src packages/contracts/src; then
  echo "Attention : le serveur ou l'app de bureau diffère de main ; cette partie demande d'intégrer puis de rouvrir Atlas."
fi
echo "Prêt : Ctrl+R dans Atlas."
