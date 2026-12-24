# Compila l'app nativa per Windows, l'installer e la versione portatile: pwsh nativo/win/compila.ps1 [-Uscita cartella]
# Servono .NET 9, Node (npm), NSIS e in vendor/: rclone.exe, restic.exe, winfsp.msi.
param([string]$Uscita = "dist-nativo")
$ErrorActionPreference = 'Stop'; $PSNativeCommandUseErrorActionPreference = $true
Set-Location (Join-Path $PSScriptRoot '../..')
$V = (Get-Content package.json -Raw | ConvertFrom-Json).version; $Node = '22.21.1'
New-Item -ItemType Directory -Force $Uscita | Out-Null; $Uscita = (Resolve-Path $Uscita).Path; $App = "$Uscita/T-Disk"
if (Test-Path $App) { Remove-Item -Recurse -Force $App }
dotnet publish nativo/win/T-Disk.csproj -c Release -o $App "-p:Version=$V" -p:DebugType=none -v q
$M = "$App/risorse/motore"; New-Item -ItemType Directory -Force "$M/nativo", "$App/risorse/vendor" | Out-Null
# motore: Node ufficiale con SHA-256 verificato
$Exe = "$Uscita/node-$Node.exe"
if (!(Test-Path $Exe)) {
  Invoke-WebRequest "https://nodejs.org/dist/v$Node/win-x64/node.exe" -OutFile $Exe
  $atteso = ((Invoke-WebRequest "https://nodejs.org/dist/v$Node/SHASUMS256.txt").Content -split "`n" | Where-Object { $_ -match '\swin-x64/node\.exe$' }) -split '\s+' | Select-Object -First 1
  if ((Get-FileHash $Exe -Algorithm SHA256).Hash -ne $atteso) { Remove-Item $Exe; throw 'node.exe: SHA-256 non corrisponde' }
}
Copy-Item $Exe "$M/node.exe"; Copy-Item nativo/nucleo.js, nativo/segredos.js "$M/nativo/"; Copy-Item -Recurse src "$M/src"; Copy-Item package.json, package-lock.json $M
Push-Location $M; npm ci --omit=dev --ignore-scripts --no-audit --no-fund --silent; Remove-Item package-lock.json; Pop-Location
Get-ChildItem "$M/node_modules" -Recurse -File -Include *.map, *.d.ts, *.md | Remove-Item
Copy-Item vendor/rclone.exe, vendor/restic.exe, vendor/winfsp.msi, vendor/LICENSE* "$App/risorse/vendor/"
# simboli in Esplora file: DLL in C++ senza dipendenze (il nome cambia solo se cambia il codice, così l'app sa se reinstallarla)
$vs = & "${env:ProgramFiles(x86)}/Microsoft Visual Studio/Installer/vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
$S = "$Uscita/simboli"; New-Item -ItemType Directory -Force $S | Out-Null
Push-Location nativo/win/simboli
cmd /c "`"$vs\VC\Auxiliary\Build\vcvars64.bat`" >nul && rc /nologo /fo `"$S\simboli.res`" simboli.rc && cl /nologo /utf-8 /std:c++17 /O2 /MT /EHsc /W4 /WX /LD simboli.cpp `"$S\simboli.res`" /Fo`"$S\\`" /Fe`"$S\simboli.dll`" /link /DEF:simboli.def ole32.lib user32.lib advapi32.lib"
Pop-Location
$h = (Get-ChildItem nativo/win/simboli -File | Sort-Object Name | ForEach-Object { (Get-FileHash $_ -Algorithm SHA256).Hash }) -join ''
$h = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::ASCII.GetBytes($h))).Substring(0, 8).ToLower()
Copy-Item "$S/simboli.dll" "$App/risorse/simboli-$h.dll"
$nsis = (Get-Command makensis -ErrorAction SilentlyContinue)?.Source ?? "${env:ProgramFiles(x86)}/NSIS/makensis.exe"
foreach ($t in 'installa', 'portatile') { & $nsis /V2 "/DVERSIONE=$V" "/DAPP=$App" "/DUSCITA=$Uscita" "nativo/win/$t.nsi" }
Get-ChildItem $Uscita -Filter *.exe | ForEach-Object { "{0} {1:N0} MB" -f $_.Name, ($_.Length / 1MB) }
