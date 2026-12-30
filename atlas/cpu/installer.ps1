# [Atlas] A40 : installe de quoi lire la température du processeur (à lancer en administrateur). -Retirer enlève tout.
#   PawnIO, un pilote signé ; la bibliothèque LibreHardwareMonitor ; AtlasCpu.cs, compilé ici ; une tâche qui le lance
#   à l'ouverture de session. Tout est dans Program Files : un programme administrateur ne doit pas pouvoir être
#   remplacé par un programme ordinaire.
param([switch]$Retirer, [string]$Journal = "$env:TEMP\atlas-cpu.log")
$ErrorActionPreference = 'Stop'
$dossier = "$env:ProgramFiles\Atlas CPU"
$tache = 'Atlas CPU'
Start-Transcript -Path $Journal -Force | Out-Null
try {
  Get-ScheduledTask -TaskName $tache -ErrorAction SilentlyContinue | ForEach-Object {
    Stop-ScheduledTask -TaskName $tache
    Unregister-ScheduledTask -TaskName $tache -Confirm:$false
  }
  Get-Process AtlasCpu -ErrorAction SilentlyContinue | Stop-Process -Force -PassThru | Wait-Process
  if (Test-Path $dossier) { Remove-Item $dossier -Recurse -Force }
  if ($Retirer) {
    winget uninstall --id namazso.PawnIO --exact --silent --accept-source-agreements
    'RETIRE'
    return
  }

  if (-not (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO' -ErrorAction SilentlyContinue)) {
    winget install --id namazso.PawnIO --exact --silent --accept-source-agreements --accept-package-agreements
    if ($LASTEXITCODE -ne 0) { throw "PawnIO : winget $LASTEXITCODE" }
  }

  New-Item -ItemType Directory $dossier | Out-Null
  $zip = "$dossier\lhm.zip"
  [Net.ServicePointManager]::SecurityProtocol = 'Tls12'
  (New-Object Net.WebClient).DownloadFile('https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/releases/download/v0.9.6/LibreHardwareMonitor.zip', $zip)
  if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne '086D9F1B5A99E643EDC2CFAAAC16051685B551E4C5AC0B32A57C58C0E529C001') { throw 'LibreHardwareMonitor : fichier inattendu' }
  Expand-Archive $zip "$dossier\lhm"
  foreach ($nom in 'LibreHardwareMonitorLib', 'System.Memory', 'System.Buffers', 'System.Numerics.Vectors', 'System.Runtime.CompilerServices.Unsafe') {
    Copy-Item "$dossier\lhm\$nom.dll" $dossier
  }
  Remove-Item $zip, "$dossier\lhm" -Recurse -Force
  & "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize /platform:x64 /target:winexe "/out:$dossier\AtlasCpu.exe" "/reference:$dossier\LibreHardwareMonitorLib.dll" "$PSScriptRoot\AtlasCpu.cs"
  if ($LASTEXITCODE -ne 0) { throw "compilation : $LASTEXITCODE" }

  $qui = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  Register-ScheduledTask -TaskName $tache `
    -Description "Donne la température du processeur à Atlas, seulement quand il la demande." `
    -Action (New-ScheduledTaskAction -Execute "$dossier\AtlasCpu.exe" -WorkingDirectory $dossier) `
    -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $qui) `
    -Principal (New-ScheduledTaskPrincipal -UserId $qui -LogonType Interactive -RunLevel Highest) `
    -Settings (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0 -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)) | Out-Null
  Start-ScheduledTask -TaskName $tache
  'INSTALLE'
} catch {
  "ECHEC : $_"
} finally {
  Stop-Transcript | Out-Null
}
