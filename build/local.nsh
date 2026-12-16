; Tasogare Local's installer (scripts/local.cjs). electron-builder keeps a copy of every installer for
; an updater Tasogare doesn't use (110 MB).
!include "${BUILD_RESOURCES_DIR}\uninstall-check.nsh"
!macro customUnInit
  !insertmacro TasogareUninstallCheck
!macroend

!macro customInstall
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "$LOCALAPPDATA\tasogare-local-updater"
!macroend

; The problem log (src/main/problems.ts) always goes, also when the data is kept: it has no use without
; the app. An update runs the uninstaller too, and keeps it. The three names are all it ever has there.
!macro customUnInstall
  !insertmacro TasogareUninstallCheck
  ${ifNot} ${isUpdated}
    SetShellVarContext current
    ; Only in a real folder: a link in its place (0x400) leads to somebody else's files. No folder is -1.
    Push $0
    System::Call 'kernel32::GetFileAttributesW(w "$LOCALAPPDATA\Tasogare Local\Problems") i .r0'
    IntOp $0 $0 & 0x400
    ${if} $0 == 0
    Delete "$LOCALAPPDATA\Tasogare Local\Problems\problems.txt"
    Delete "$LOCALAPPDATA\Tasogare Local\Problems\problems.tmp"
    Delete "$LOCALAPPDATA\Tasogare Local\Problems\open.txt"
    RMDir "$LOCALAPPDATA\Tasogare Local\Problems"
    RMDir "$LOCALAPPDATA\Tasogare Local"
    ${endIf}
    Pop $0
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endIf}
  ${endIf}
!macroend
