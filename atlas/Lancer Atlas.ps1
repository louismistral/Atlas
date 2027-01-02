# [Atlas] Lanceur d'Atlas (raccourci du Bureau « Atlas »). Voir ATLAS.md.
# Ouvre l'app de bureau sans fenêtre noire. Recompile seulement si le code a changé depuis la dernière
# compilation réussie (empreinte : commit + modifications + fichiers nouveaux).
# shortcut: empreinte git seulement, un fichier ignoré par git qui change ne déclenche pas de compilation.
# Pas 'Stop' : sous PowerShell 5.1, la moindre ligne sur stderr (avertissements de git, de vp) arrêterait le script.
$ErrorActionPreference = 'Continue'
Set-Location (Split-Path $PSScriptRoot -Parent)
$vp = Join-Path $env:LOCALAPPDATA 'vite-plus\bin\vp.exe'
$gitDir = (git rev-parse --absolute-git-dir)
$stamp = Join-Path $gitDir 'atlas-build-stamp'
$log = Join-Path $gitDir 'atlas-build.log'
. (Join-Path $PSScriptRoot 'progression.ps1') # [Atlas] A0 : temps restant approché

# Rien de modifié, le cas de presque tous les lancements : `git status` le dit en 0,4 s, le détail demande 1,5 à 3 s.
$propre = -not (git --no-optional-locks status --porcelain)
$state = (git rev-parse HEAD) + "`n"
if (-not $propre) { $state += (git -c core.safecrlf=false diff HEAD 2>$null) -join "`n" }
$state += "`n"
if (-not $propre) { $state += (git ls-files --others --exclude-standard) -join "`n" }
$sha = [System.Security.Cryptography.SHA256]::Create()
$key = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($state)))
$old = if (Test-Path $stamp) { Get-Content $stamp -Raw } else { '' }

# [Atlas] A0 : `verifier.sh` a souvent déjà compilé ce contenu dans un atelier. Le reprendre demande quelques secondes, le
# recompiler deux minutes. Rend $true si c'est fait.
function Copy-AtlasCompilation {
  if (-not $propre) { return $false }
  foreach ($trace in Get-ChildItem (Join-Path $gitDir 'worktrees\*\atlas-compile') -ErrorAction SilentlyContinue) {
    $arbre = "$(Get-Content $trace -Raw)".Trim()
    if ($arbre -notmatch '^[0-9a-f]{40,64}$') { continue }
    # Le même contenu, à part ce qui ne se compile pas.
    git diff --quiet $arbre HEAD -- . ':!ATLAS.md' ':!atlas' 2>$null
    if ($LASTEXITCODE -ne 0) { continue }
    $atelier = Split-Path (Get-Content (Join-Path $trace.DirectoryName 'gitdir') -Raw).Trim() -Parent
    $dossiers = 'apps\server\dist', 'apps\desktop\dist-electron'
    $sources = @($dossiers | ForEach-Object { Join-Path $atelier $_ } | Where-Object { Test-Path $_ })
    if ($sources.Count -ne $dossiers.Count) { continue }
    # Recompilé depuis : ce n'est plus ce qui a été vérifié.
    if (Get-ChildItem $sources -Recurse -File | Where-Object { $_.LastWriteTime -gt $trace.LastWriteTime } | Select-Object -First 1) { continue }
    Write-Host 'Reprise de la compilation déjà vérifiée'
    foreach ($dossier in $dossiers) {
      robocopy (Join-Path $atelier $dossier) $dossier /MIR /MT:16 /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
      if ($LASTEXITCODE -ge 8) { return $false }
    }
    return $true
  }
  $false
}

if ($old.Trim() -ne $key) {
  Add-Type -AssemblyName PresentationFramework
  # [Atlas] A0 : ne rien installer ni compiler sous un Atlas ouvert (fichiers verrouillés, app ouverte cassée)
  $root = (Get-Location).Path
  if (Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$root\*" }) {
    [System.Windows.MessageBox]::Show("Atlas a changé et doit être recompilé : le fermer, puis relancer le raccourci.", 'Atlas') | Out-Null
    exit 1
  }
  # [Atlas] A0 : nouvelle version de T3 → copie des fichiers de userdata (base des sessions comprise) avant que
  # la nouvelle version les convertisse ; revenir au code d'avant ne les reconvertit pas. Seule la dernière est gardée.
  $baseStamp = Join-Path $gitDir 'atlas-base-lancee'
  $base = (Get-Content 'atlas/base-t3.txt' -Raw).Trim()
  $oldBase = if (Test-Path $baseStamp) { (Get-Content $baseStamp -Raw).Trim() } else { $base }
  # Seulement en avançant : après un retour en arrière, la copie gardée est celle à remettre, ne pas l'écraser.
  git merge-base --is-ancestor $oldBase $base 2>$null
  if ($oldBase -ne $base -and $LASTEXITCODE -eq 0) {
    # shortcut: userdata par défaut (~/.t3/userdata), ignore T3CODE_HOME
    $userdata = Join-Path $HOME '.t3\userdata'
    $save = Join-Path $HOME '.t3\atlas-avant-maj'
    Remove-Item $save -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory $save | Out-Null
    Get-ChildItem $userdata -File | Copy-Item -Destination $save
    Set-Content (Join-Path $save 'version.txt') "T3 $oldBase, copie du $(Get-Date -Format s)"
  }
  # [Atlas] A0 : dépendances changées (mise à jour de T3) → réinstaller avant de compiler ; le lockfile reste celui de T3
  Set-Content $log ''
  $lockStamp = Join-Path $gitDir 'atlas-install-stamp'
  $lockKey = (Get-FileHash 'pnpm-lock.yaml').Hash
  $oldLock = if (Test-Path $lockStamp) { (Get-Content $lockStamp -Raw).Trim() } else { '' }
  if ($oldLock -ne $lockKey) {
    $code = Invoke-AtlasEtape 'Installation des dépendances' "`"$vp`" i" $log (Join-Path $gitDir 'atlas-durees-installation') 170
    if ($code -ne 0) {
      [System.Windows.MessageBox]::Show("L'installation des dépendances d'Atlas a échoué.`nJournal : $log", 'Atlas') | Out-Null
      Start-Process notepad $log
      exit 1
    }
    git checkout -q -- pnpm-lock.yaml
    Set-Content $lockStamp $lockKey -NoNewline
  }
  $code = if (Copy-AtlasCompilation) { 0 } else {
    Invoke-AtlasEtape 'Compilation' "`"$vp`" run build:desktop" $log (Join-Path $gitDir 'atlas-durees-compilation') 105
  }
  if ($code -ne 0) {
    [System.Windows.MessageBox]::Show("La compilation d'Atlas a échoué.`nJournal : $log", 'Atlas') | Out-Null
    Start-Process notepad $log
    exit 1
  }
  Set-Content $stamp $key -NoNewline
  Set-Content $baseStamp $base -NoNewline
}

# [Atlas] A21 : identifiant propre à Atlas ; la barre des tâches prend l'icône du raccourci du menu Démarrer qui le porte
$env:T3CODE_DESKTOP_APP_USER_MODEL_ID = 'louismistral.atlas'
# [Atlas] A21 : la fenêtre dit à Windows de relancer ce script quand on l'épingle (sinon il épingle electron.exe)
$env:ATLAS_LANCEUR = $PSCommandPath
& $vp run start:desktop
