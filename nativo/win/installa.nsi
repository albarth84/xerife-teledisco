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

; Toglie la versione con Electron (login e impostazioni stanno altrove e restano). Non si usa il suo programma di
; disinstallazione: chiude tutti i T-Disk.exe, compreso questo installer, e continua a cancellare dopo essere tornato.
Function TogliVecchia
  StrCpy $0 0
  ciclo:
    EnumRegKey $1 HKCU "${REG}" $0
    StrCmp $1 "" fine
    IntOp $0 $0 + 1
    StrCmp $1 "T-Disk-nativa" ciclo
    ReadRegStr $2 HKCU "${REG}\$1" "DisplayName"
    StrCpy $3 $2 6
    StrCmp $3 "T-Disk" 0 ciclo
    ReadRegStr $4 HKCU "Software\$1" "InstallLocation"
    ${If} $4 == ""
      StrCpy $4 "$LOCALAPPDATA\Programs\T-Disk"
    ${EndIf}
    IfFileExists "$4\resources\app.asar" 0 ciclo
    RMDir /r "$4\resources"
    RMDir /r "$4\locales"
    Delete "$4\*.pak"
    Delete "$4\*.dll"
    Delete "$4\*.bin"
    Delete "$4\icudtl.dat"
    Delete "$4\vk_swiftshader_icd.json"
    Delete "$4\LICENSE*"
    Delete "$4\uninstallerIcon.ico"
    Delete "$4\T-Disk.exe"
    Delete "$4\Uninstall T-Disk.exe"
    RMDir "$4"
    DeleteRegKey HKCU "Software\$1"
    DeleteRegKey HKCU "${REG}\$1"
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
  ; i simboli in Esplora file stanno in Programmi: per toglierli serve il permesso di amministratore
  SetRegView 64
  ReadRegStr $0 HKLM "Software\T-Disk" "Simboli"
  ${If} $0 != ""
    ${IfNot} ${Silent}
      ExecShellWait "runas" "$INSTDIR\T-Disk.exe" "--simboli-togli"
    ${EndIf}
  ${EndIf}
  DeleteRegKey HKCU "Software\T-Disk"
  RMDir /r "$INSTDIR\risorse"
  Delete "$INSTDIR\*.*"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\T-Disk.lnk"
  Delete "$DESKTOP\T-Disk.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "T-Disk"
  DeleteRegKey HKCU "${REG}\T-Disk-nativa"
SectionEnd
