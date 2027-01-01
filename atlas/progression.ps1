# [Atlas] A0 : temps restant approché pendant l'installation et la compilation, dans le terminal du lanceur.
# L'estimation est la médiane des 5 dernières durées réussies (fichier dans .git), ou $Defaut la première fois.
function Format-AtlasDuree([int]$Secondes) {
  if ($Secondes -lt 60) { return "$Secondes s" }
  '{0} min {1:00}' -f [math]::Floor($Secondes / 60), ($Secondes % 60)
}

# Lance la commande (sortie ajoutée au journal), affiche l'avancement, et rend son code de sortie.
function Invoke-AtlasEtape([string]$Nom, [string]$Commande, [string]$Journal, [string]$Durees, [int]$Defaut) {
  $connues = @(Get-Content $Durees -ErrorAction SilentlyContinue | Where-Object { $_ -match '^\d+$' } | ForEach-Object { [int]$_ })
  $prevu = if ($connues.Count) { @($connues | Sort-Object)[[math]::Floor($connues.Count / 2)] } else { $Defaut }
  $prevu = [math]::Max(1, $prevu)
  Write-Host "$Nom : environ $(Format-AtlasDuree $prevu), fin vers $((Get-Date).AddSeconds($prevu).ToString('HH:mm'))"
  $debut = [Diagnostics.Stopwatch]::StartNew()
  $p = Start-Process cmd.exe -ArgumentList "/c `"$Commande >> `"$Journal`" 2>&1`"" -NoNewWindow -PassThru
  $null = $p.Handle # sans ça, PowerShell 5.1 perd le code de sortie
  $esc = [char]27; $bel = [char]7
  do {
    $passe = [int]$debut.Elapsed.TotalSeconds
    $part = [int][math]::Min(99, 100 * $passe / $prevu)
    # Arrondi à 5 s : ce n'est qu'une estimation.
    $reste = [int]([math]::Ceiling(($prevu - $passe) / 5) * 5)
    $texte = if ($reste -gt 0) { "encore environ $(Format-AtlasDuree $reste)" } else { "plus long que d'habitude, $(Format-AtlasDuree $passe) déjà" }
    $plein = [int]($part / 5)
    $barre = ([string][char]0x2588 * $plein) + ([string][char]0x2591 * (20 - $plein))
    # La fenêtre est réduite : le titre et la barre verte (OSC 9;4) se lisent dans la barre des tâches.
    Write-Host -NoNewline ("$esc]9;4;1;$part$bel`r" + "  $barre $part %  $texte".PadRight(70))
    try { $Host.UI.RawUI.WindowTitle = "Atlas : $texte" } catch {}
  } until ($p.WaitForExit(1000))
  $passe = [int]$debut.Elapsed.TotalSeconds
  $fin = if ($p.ExitCode -eq 0) { "terminé en $(Format-AtlasDuree $passe)" } else { "échec après $(Format-AtlasDuree $passe)" }
  Write-Host ("$esc]9;4;0;0$bel`r" + "  $fin".PadRight(78))
  try { $Host.UI.RawUI.WindowTitle = 'Atlas' } catch {}
  if ($p.ExitCode -eq 0) { @($connues + $passe) | Select-Object -Last 5 | Set-Content $Durees }
  $p.ExitCode
}
