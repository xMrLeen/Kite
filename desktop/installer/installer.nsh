; Chorus installer additions: the bundled CLIs (resources\tools) go on the user's PATH.

!macro customInstall
  InitPluginsDir
  File "/oname=$PLUGINSDIR\chorus-path.ps1" "${PROJECT_DIR}\installer\chorus-path.ps1"
  nsExec::Exec 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\chorus-path.ps1" add "$INSTDIR\resources\tools"'
  Pop $0
!macroend

!macro customUnInstall
  InitPluginsDir
  File "/oname=$PLUGINSDIR\chorus-path.ps1" "${PROJECT_DIR}\installer\chorus-path.ps1"
  nsExec::Exec 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\chorus-path.ps1" remove "$INSTDIR\resources\tools"'
  Pop $0
!macroend
