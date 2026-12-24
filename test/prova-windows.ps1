# Installa T-Disk, apre ogni schermata con dati di esempio, la fotografa e verifica che l'app si chiuda pulita.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type 'using System; using System.Runtime.InteropServices; public static class W { [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); public struct R { public int L, T, Rg, B; } }'
New-Item -ItemType Directory -Force foto | Out-Null
# si parte dalla versione con Electron, come sui computer che si aggiornano: login e avvio automatico devono restare
$Run = 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Run'; $Un = 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall/*'
gh release download v0.12.0 --pattern T-Disk.exe --output vecchia.exe --clobber; if ($LASTEXITCODE) { throw 'versione 0.12.0 non scaricata' }
Start-Process ./vecchia.exe -ArgumentList '/S' -Wait
$v = @(Get-ItemProperty $Un | Where-Object DisplayName -like 'T-Disk*'); if ($v.Count -ne 1) { throw "0.12.0 non installata ($($v.Count))" }
"0.12.0 in $(Split-Path $v[0].DisplayIcon)"
$dv = "$env:APPDATA/Xerife TeleDisco/dados"; New-Item -ItemType Directory -Force $dv | Out-Null; Set-Content "$dv/segno.txt" 'resta'
New-ItemProperty $Run -Name 'tech.xerife.teledisco' -Value '"C:\vecchia\T-Disk.exe" --oculto' -Force | Out-Null
$p = Start-Process dist-nativo/T-Disk.exe -ArgumentList '/S' -Wait -PassThru; if ($p.ExitCode) { throw "installer: $($p.ExitCode)" }
$app = "$env:LOCALAPPDATA/Programs/T-Disk/T-Disk.exe"; if (!(Test-Path $app)) { throw 'app non installata' }
$v = @(Get-ItemProperty $Un | Where-Object DisplayName -like 'T-Disk*'); if ($v.Count -ne 1 -or $v[0].PSChildName -ne 'T-Disk-nativa') { throw "restano: $($v.DisplayName -join ', ')" }
foreach ($f in 'risorse/motore/node.exe', 'risorse/vendor/rclone.exe', 'Disinstalla.exe') { if (!(Test-Path "$env:LOCALAPPDATA/Programs/T-Disk/$f")) { throw "manca $f" } }
$resti = Get-ChildItem "$env:LOCALAPPDATA/Programs/T-Disk" | Where-Object Name -notin 'T-Disk.exe', 'risorse', 'Disinstalla.exe'; if ($resti) { throw "file della versione precedente: $($resti.Name -join ', ')" }
if (!(Test-Path "$dv/segno.txt")) { throw 'dati della versione precedente cancellati' }
$r = Get-ItemProperty $Run; if ($r.'tech.xerife.teledisco' -or $r.'T-Disk' -ne "`"$env:LOCALAPPDATA\Programs\T-Disk\T-Disk.exe`" --oculto") { throw "avvio con Windows: $($r.'T-Disk')" }
'OK: aggiornamento dalla 0.12.0'
$env:TDISK_DADOS = "$PWD/dati-prova"
function Foto($nome, $attesa = 9) {
  $p = Start-Process $app -PassThru; Start-Sleep $attesa; $p.Refresh()
  if ($p.HasExited) { throw "$nome : l'app si è chiusa ($($p.ExitCode))" }
  [W]::SetForegroundWindow($p.MainWindowHandle) | Out-Null; Start-Sleep 1
  $r = New-Object W+R; [W]::GetWindowRect($p.MainWindowHandle, [ref]$r) | Out-Null
  $w = $r.Rg - $r.L; $h = $r.B - $r.T; if ($w -lt 300) { throw "$nome : finestra non trovata" }
  $b = New-Object Drawing.Bitmap $w, $h; $g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($r.L, $r.T, 0, 0, $b.Size); $b.Save("$PWD/foto/$nome.png"); $g.Dispose()
  Stop-Process $p -Force; Start-Sleep 3
  if (Get-Process node -ErrorAction SilentlyContinue | Where-Object Path -like '*T-Disk*') { throw "$nome : il motore è rimasto acceso" }
  "OK: $nome ${w}x$h"
}
Foto 'accesso' 15 # motore vero: deve arrivare al QR di Telegram
Get-Content dati-prova/registro.log -Tail 4
$env:TDISK_MOTOR = "$PWD/test/motore-finto.js"
foreach ($t in 'unidade', 'backup', 'sync', 'cestino', 'opcoes', 'registro') { $env:TDISK_TELA = $t; Foto $t }
$env:TDISK_TELA = 'backup'; $env:TDISK_NAVEGAR = '1'; Foto 'sfoglia'
$u = Start-Process "$env:LOCALAPPDATA/Programs/T-Disk/Disinstalla.exe" -ArgumentList '/S' -PassThru; Start-Sleep 15
if (Test-Path $app) { throw 'la disinstallazione ha lasciato l''app' }
'TUTTO OK'
