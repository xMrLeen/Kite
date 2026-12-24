; Kite installer additions: Chorus, the name before 3.0, is replaced, and the bundled CLIs (resources\tools) go on the user's PATH.

!macro customInit
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\9c53dd40-7243-5cdd-8ef9-6952c37d09c9" "UninstallString"
  ${if} $R0 != ""
    StrCpy $R1 "Chorus is now called Kite.$\r$\n$\r$\nThis setup installs Kite and then removes Chorus. Your settings, chats and keys stay. If Chorus is running it will be closed, and its terminals with it."
    ${if} $LANGUAGE == 1031
      StrCpy $R1 "Chorus heißt jetzt Kite.$\r$\n$\r$\nDieses Setup installiert Kite und entfernt danach Chorus. Deine Einstellungen, Chats und Schlüssel bleiben. Läuft Chorus gerade, wird es geschlossen, auch seine Terminals."
    ${endif}
    MessageBox MB_OKCANCEL|MB_ICONINFORMATION "$R1" /SD IDOK IDOK +2
    Quit
  ${endif}
!macroend

!macro customInstall
  InitPluginsDir
  File "/oname=$PLUGINSDIR\from-chorus.ps1" "${PROJECT_DIR}\installer\from-chorus.ps1"
  nsExec::Exec 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\from-chorus.ps1" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  File "/oname=$PLUGINSDIR\kite-path.ps1" "${PROJECT_DIR}\installer\kite-path.ps1"
  nsExec::Exec 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\kite-path.ps1" add "$INSTDIR\resources\tools"'
  Pop $0
!macroend

!macro customUnInstall
  InitPluginsDir
  File "/oname=$PLUGINSDIR\kite-path.ps1" "${PROJECT_DIR}\installer\kite-path.ps1"
  nsExec::Exec 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\kite-path.ps1" remove "$INSTDIR\resources\tools"'
  Pop $0
!macroend
