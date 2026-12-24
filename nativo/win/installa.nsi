; Installer di T-Disk per l'utente corrente (nessun permesso di amministratore)
Unicode true
!include MUI2.nsh
!include LogicLib.nsh
Name "T-Disk"
OutFile "${USCITA}\T-Disk.exe"
InstallDir "$LOCALAPPDATA\Programs\T-Disk"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ICON "..\..\assets\icon.ico"
!define MUI_UNICON "..\..\assets\icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\T-Disk.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Italian"
!insertmacro MUI_LANGUAGE "English"
!define RUN "Software\Microsoft\Windows\CurrentVersion\Run"
!define REG "Software\Microsoft\Windows\CurrentVersion\Uninstall"
VIProductVersion "${VERSIONE}.0"
VIAddVersionKey "ProductName" "T-Disk"
VIAddVersionKey "FileVersion" "${VERSIONE}"
VIAddVersionKey "FileDescription" "T-Disk"
VIAddVersionKey "LegalCopyright" "T-Disk"

!macro Chiudi un
Function ${un}ChiudiApp
  ; il motore smonta l'unità quando l'app si chiude: gli lascia qualche secondo
  ; (l'installer ha lo stesso nome dell'app: esclude se stesso)
  System::Call 'kernel32::GetCurrentProcessId() i .r9'
  nsExec::Exec 'taskkill /F /IM T-Disk.exe /FI "PID ne $9"'
  Pop $8
  Sleep 4000
FunctionEnd
!macroend
!insertmacro Chiudi ""
!insertmacro Chiudi "un."

; toglie la versione con Electron (login e impostazioni stanno altrove e restano)
Function TogliVecchia
  StrCpy $0 0
  ciclo:
    EnumRegKey $1 HKCU "${REG}" $0
    StrCmp $1 "" fine
    IntOp $0 $0 + 1
    StrCmp $1 "T-Disk-nativa" ciclo
    ReadRegStr $2 HKCU "${REG}\$1" "DisplayName"
    StrCpy $3 $2 6
    ${If} $3 != "T-Disk"
      Goto ciclo
    ${EndIf}
    ReadRegStr $4 HKCU "${REG}\$1" "QuietUninstallString"
    ${If} $4 != ""
      ExecWait '$4'
      ; il programma di disinstallazione continua da una copia temporanea: è finito quando toglie la sua chiave
      StrCpy $6 0
      attesa:
        Sleep 1000
        IntOp $6 $6 + 1
        ReadRegStr $7 HKCU "${REG}\$1" "DisplayName"
        StrCmp $7 "" tolta
        IntCmp $6 90 tolta attesa tolta
      tolta:
      Sleep 2000
    ${EndIf}
    StrCpy $5 $5x
    StrCmp $5 "xxx" fine ; mai all'infinito
    StrCpy $0 0
    Goto ciclo
  fine:
FunctionEnd

; "Avvia con Windows" della versione con Electron: stesso avvio, nome e percorso nuovi
Function SpostaAvvio
  ReadRegStr $0 HKCU "${RUN}" "tech.xerife.teledisco"
  ${If} $0 != ""
    DeleteRegValue HKCU "${RUN}" "tech.xerife.teledisco"
    WriteRegStr HKCU "${RUN}" "T-Disk" '"$INSTDIR\T-Disk.exe" --oculto'
  ${EndIf}
FunctionEnd

Section
  Call ChiudiApp
  Call TogliVecchia
  Call SpostaAvvio
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\risorse"
  File /r "${APP}\*.*"
  WriteUninstaller "$INSTDIR\Disinstalla.exe"
  CreateShortCut "$SMPROGRAMS\T-Disk.lnk" "$INSTDIR\T-Disk.exe"
  CreateShortCut "$DESKTOP\T-Disk.lnk" "$INSTDIR\T-Disk.exe"
  WriteRegStr HKCU "${REG}\T-Disk-nativa" "DisplayName" "T-Disk ${VERSIONE}"
  WriteRegStr HKCU "${REG}\T-Disk-nativa" "DisplayVersion" "${VERSIONE}"
  WriteRegStr HKCU "${REG}\T-Disk-nativa" "DisplayIcon" "$INSTDIR\T-Disk.exe"
  WriteRegStr HKCU "${REG}\T-Disk-nativa" "UninstallString" '"$INSTDIR\Disinstalla.exe"'
  WriteRegStr HKCU "${REG}\T-Disk-nativa" "QuietUninstallString" '"$INSTDIR\Disinstalla.exe" /S'
SectionEnd

Section Uninstall
  Call un.ChiudiApp
  RMDir /r "$INSTDIR\risorse"
  Delete "$INSTDIR\*.*"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\T-Disk.lnk"
  Delete "$DESKTOP\T-Disk.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "T-Disk"
  DeleteRegKey HKCU "${REG}\T-Disk-nativa"
SectionEnd
