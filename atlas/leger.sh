# [Atlas] A0 : à charger (`. atlas/leger.sh`) avant une étape lourde, pour que le PC de Louis reste fluide.
# Priorité basse : Atlas, Photoshop et le reste passent devant, et tout ce qu'on lance ensuite en hérite.
# Une seule étape lourde à la fois, toutes sessions confondues : deux contrôles ensemble saturent la mémoire.
powershell.exe -NoProfile -Command "(Get-Process -Id $(cat /proc/$$/winpid)).PriorityClass = 'BelowNormal'" 2>/dev/null || true
# 6 fils pour les types au lieu de 24 : presque moitié moins de mémoire (5,4 → 3,1 Go sur apps/web), même durée.
export RAYON_NUM_THREADS=6
atlas_verrou=$HOME/.t3/worktrees/atlas/.etape-lourde
atlas_debut=$SECONDS
mkdir -p "$(dirname "$atlas_verrou")"
until mkdir "$atlas_verrou" 2>/dev/null; do
  # Sa session a été tuée au milieu : le verrou ne tient plus à personne.
  atlas_tenu=$(cat "$atlas_verrou/pid" 2>/dev/null || true)
  if [ -n "$atlas_tenu" ] && ! kill -0 "$atlas_tenu" 2>/dev/null; then rm -f "$atlas_verrou/pid"; rmdir "$atlas_verrou" 2>/dev/null || true; continue; fi
  [ $((SECONDS - atlas_debut)) -gt 1 ] || echo "Une autre session fait une étape lourde : j'attends mon tour."
  sleep 3
done
echo $$ >"$atlas_verrou/pid"
trap 'rm -f "$atlas_verrou/pid"; rmdir "$atlas_verrou" 2>/dev/null' EXIT
