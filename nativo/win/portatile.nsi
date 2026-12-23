; Versione portatile: si estrae in una cartella temporanea e tiene i dati accanto al file .exe
Unicode true
!include LogicLib.nsh
Name "T-Disk"
OutFile "${USCITA}\T-Disk-Portatile.exe"
Icon "..\..\assets\icon.ico"
RequestExecutionLevel user
SilentInstall silent
SetCompressor /SOLID lzma
VIProductVersion "${VERSIONE}.0"
VIAddVersionKey "ProductName" "T-Disk"
VIAddVersionKey "FileVersion" "${VERSIONE}"
VIAddVersionKey "FileDescription" "T-Disk Portatile"
VIAddVersionKey "LegalCopyright" "T-Disk"
!include FileFunc.nsh
Section
  StrCpy $INSTDIR "$LOCALAPPDATA\T-Disk-Portatile\${VERSIONE}"
  ${IfNot} ${FileExists} "$INSTDIR\pronto.txt" ; estratta una volta sola per versione
    RMDir /r "$LOCALAPPDATA\T-Disk-Portatile"
    SetOutPath "$INSTDIR"
    File /r "${APP}\*.*"
    FileOpen $0 "$INSTDIR\pronto.txt" w
    FileClose $0
  ${EndIf}
  SetOutPath "$EXEDIR"
  System::Call 'kernel32::SetEnvironmentVariable(t "TDISK_PORTATILE", t "$EXEDIR")'
  System::Call 'kernel32::SetEnvironmentVariable(t "TDISK_EXE", t "$EXEPATH")'
  ${GetParameters} $1
  Exec '"$INSTDIR\T-Disk.exe" $1'
SectionEnd
