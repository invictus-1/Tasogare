; Tasogare Local's installer (scripts/local.cjs). electron-builder keeps a copy of every installer for
; an updater Tasogare doesn't use (110 MB).
!macro customInstall
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "$LOCALAPPDATA\tasogare-local-updater"
!macroend
