# [Atlas] A0 : ouvre le T3 officiel installé, pour le comparer avec ATLAS T3, sur des données à part (~/.t3-officiel).
# Lancé tel quel, il prendrait ~/.t3/userdata et le profil Electron d'ATLAS T3 : la même base de sessions
# (convertie s'il est plus récent), ses tâches planifiées lancées deux fois, et une seule des deux apps ouverte.
$raccourcis = @([Environment]::GetFolderPath('Desktop'), (Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Microsoft\Windows\Start Menu\Programs'))
$base = Join-Path $HOME '.t3-officiel'
$env:T3CODE_HOME = $base
# Le profil Electron (réglages de l'interface, verrou d'instance unique) suit APPDATA.
$env:APPDATA = Join-Path $base 'appdata'
New-Item -ItemType Directory -Force $env:APPDATA | Out-Null
# L'installeur et les mises à jour de T3 remettent des raccourcis qui l'ouvrent sur les vraies données.
foreach ($dossier in $raccourcis) { Remove-Item -LiteralPath (Join-Path $dossier 'T3 Code (Beta).lnk') -ErrorAction SilentlyContinue }
Start-Process (Join-Path $env:LOCALAPPDATA 'Programs\t3code\T3 Code (Beta).exe') -PassThru
