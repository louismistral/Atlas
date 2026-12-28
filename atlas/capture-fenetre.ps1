# [Atlas] A0 : capture d'une fenêtre d'Atlas (essai à part, contrôle après bascule). Ex. : -Filtre "worktrees\atlas" ou -Filtre "00 - Repo - Atlas".
# Capture la plus grande fenêtre visible (hors outils de développement) des electron.exe dont le chemin contient $Filtre.
param([string]$Filtre, [string]$Sortie)
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class W {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Ri, B; }
  public delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
  public static List<IntPtr> All() { var l = new List<IntPtr>(); EnumWindows((h, x) => { l.Add(h); return true; }, IntPtr.Zero); return l; }
}
"@
# Sans ça, sur un écran mis à l'échelle (150 %), la taille lue est réduite et la capture coupée.
[void][W]::SetProcessDPIAware()
$pids = @(Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "*$Filtre*" } | ForEach-Object Id)
$best = $null; $bestArea = 0
foreach ($h in [W]::All()) {
  $id = 0; [void][W]::GetWindowThreadProcessId($h, [ref]$id)
  if ($pids -notcontains [int]$id -or -not [W]::IsWindowVisible($h)) { continue }
  $sb = New-Object System.Text.StringBuilder 256; [void][W]::GetWindowText($h, $sb, 256); $t = $sb.ToString()
  if ($t -eq '' -or $t -like 'Developer Tools*') { continue }
  $r = New-Object W+R; [void][W]::GetWindowRect($h, [ref]$r); $a = ($r.Ri - $r.L) * ($r.B - $r.T)
  if ($a -gt $bestArea) { $best = @{ H = $h; R = $r; T = $t }; $bestArea = $a }
}
if (-not $best) { "aucune fenêtre"; exit 1 }
# Une fenêtre cachée derrière d'autres ne se redessine plus (Chromium) : la capture garderait une vieille image.
[void][W]::SetWindowPos($best.H, [IntPtr](-1), 0, 0, 0, 0, 0x43); Start-Sleep 8
[void][W]::SetWindowPos($best.H, [IntPtr](-2), 0, 0, 0, 0, 0x13)
$r = $best.R
$bmp = New-Object System.Drawing.Bitmap ($r.Ri - $r.L), ($r.B - $r.T)
$g = [System.Drawing.Graphics]::FromImage($bmp); $dc = $g.GetHdc()
[void][W]::PrintWindow($best.H, $dc, 2); $g.ReleaseHdc($dc)
$bmp.Save($Sortie); "capture : $($best.T) $($bmp.Width)x$($bmp.Height)"
