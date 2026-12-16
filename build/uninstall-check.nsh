; Both editions, every uninstall mode. These functions only inspect. The stock
; uninstaller and its original cleanup hooks run only after a successful check.
!include "FileFunc.nsh"
!ifdef BUILD_UNINSTALLER
Function un.TasogareStop
  SetErrorLevel 11
  IfSilent +2
  MessageBox MB_ICONSTOP|MB_OK "Tasogare could not verify its installation or data folders. No files were removed. Check the installation location and any linked folders."
  Quit
FunctionEnd

; Stack argument is a path. Missing profile components are allowed. Denied
; access is different from a missing component. Inspect every existing parent.
Function un.TasogarePath
  Exch $0
  Push $1
  Push $2
  StrCpy $1 $0 2 1
  StrCmp $1 ":\" 0 badPath
  checkPath:
    StrLen $1 $0
    IntCmp $1 248 badPath 0 badPath
    System::Call 'kernel32::GetFileAttributesW(w r0) i .r1 ?e'
    Pop $2
    StrCmp $1 -1 absentPath
    IntOp $1 $1 & 0x400
    StrCmp $1 0 parentPath badPath
  absentPath:
    StrCmp $2 2 parentPath
    StrCmp $2 3 parentPath badPath
  parentPath:
    StrLen $1 $0
    IntCmp $1 3 pathDone pathDone
    ${GetParent} "$0" $1
    StrCmp $1 "" badPath
    StrCmp $1 $0 badPath
    StrCpy $0 $1
    StrLen $1 $0
    IntCmp $1 2 pathDone badPath checkPath
  badPath:
    Call un.TasogareStop
  pathDone:
    Pop $2
    Pop $1
    Pop $0
FunctionEnd

; A recursive delete or the update's recursive rename may reach a junction
; below an otherwise ordinary installation. Inspect the tree before either.
Function un.TasogareTree
  Exch $0
  Push $1
  Push $2
  Push $3
  Push $4
  ClearErrors
  FindFirst $1 $2 "$0\*"
  IfErrors badTree
  item:
    StrCmp $2 "" doneTree
    StrCmp $2 "." nextItem
    StrCmp $2 ".." nextItem
    StrCpy $3 "$0\$2"
    StrLen $4 $3
    IntCmp $4 248 badTree 0 badTree
    System::Call 'kernel32::GetFileAttributesW(w r3) i .r4'
    StrCmp $4 -1 badTree
    IntOp $3 $4 & 0x400
    StrCmp $3 0 0 badTree
    IntOp $3 $4 & 0x10
    StrCmp $3 0 nextItem
    Push "$0\$2"
    Call un.TasogareTree
  nextItem:
    ClearErrors
    FindNext $1 $2
    IfErrors doneTree item
  badTree:
    Call un.TasogareStop
  doneTree:
    FindClose $1
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
FunctionEnd
!endif

; An update runs the installed version's uninstaller first, silently. When its check stops it (11),
; electron-builder's own words would be "Failed to uninstall old application files", and Tasogare,
; which closed for the update, wouldn't open again. Nothing was removed then, so say that, and how
; to go on. Every other failure keeps electron-builder's handling.
!macro TasogareUninstallResult
  ${If} ${Errors}
    DetailPrint "Uninstall was not successful. Not able to launch uninstaller!"
  ${ElseIf} $R0 == 11
    MessageBox MB_OK|MB_ICONEXCLAMATION "Tasogare wasn't updated, and nothing was changed.$\r$\n$\r$\nThe version on this PC checks that its folders are ordinary folders before it is replaced, and one of them isn't: a folder may be a link to another place, or a path may be too long. Your chats and writing are where they were.$\r$\n$\r$\nOpen Tasogare again from the Start menu. The update can go in once its folders are ordinary ones."
    SetErrorLevel 11
    Quit
  ${ElseIf} $R0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0"
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend
!macro customUnInstallCheck
  !insertmacro TasogareUninstallResult
!macroend
!macro customUnInstallCheckCurrentUser
  !insertmacro TasogareUninstallResult
!macroend

!macro TasogareRequireFile relative
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\${relative}") i .r0'
  IntOp $0 $0 & 0x410
  StrCmp $0 0 +2
  Call un.TasogareStop
!macroend

!macro TasogareUninstallCheck
  Push $0
  Push $1
  ClearErrors
  ${GetParameters} $0
  ${GetOptions} $0 "--delete-app-data" $1
  IfErrors +2
  Call un.TasogareStop
  ClearErrors
  GetFullPathName $0 "$INSTDIR"
  IfErrors 0 +2
  Call un.TasogareStop
  StrCmp $0 "$INSTDIR" +2
  Call un.TasogareStop
  StrLen $1 $0
  IntCmp $1 3 0 0 +2
  Call un.TasogareStop
  Push "$INSTDIR"
  Call un.TasogarePath
  Push "$INSTDIR\resources"
  Call un.TasogarePath
  !insertmacro TasogareRequireFile "${APP_EXECUTABLE_FILENAME}"
  !insertmacro TasogareRequireFile "${UNINSTALL_FILENAME}"
  !insertmacro TasogareRequireFile "resources\app.asar"
  !insertmacro TasogareRequireFile "resources.pak"
  !insertmacro TasogareRequireFile "icudtl.dat"
  ClearErrors
  GetDLLVersion "$INSTDIR\${APP_EXECUTABLE_FILENAME}" $0 $1
  IfErrors 0 +2
  Call un.TasogareStop
  Push "$INSTDIR"
  Call un.TasogareTree
  SetShellVarContext current
  Push "$APPDATA\Twilight"
  Call un.TasogarePath
  Push "$APPDATA\${PRODUCT_FILENAME}"
  Call un.TasogarePath
  Push "$LOCALAPPDATA\${PRODUCT_FILENAME}\Problems"
  Call un.TasogarePath
  Push "$LOCALAPPDATA\${PRODUCT_FILENAME}\Problems\problems.txt"
  Call un.TasogarePath
  Push "$LOCALAPPDATA\${PRODUCT_FILENAME}\Problems\problems.tmp"
  Call un.TasogarePath
  Push "$LOCALAPPDATA\${PRODUCT_FILENAME}\Problems\open.txt"
  Call un.TasogarePath
  StrCmp $installMode "all" 0 +2
  SetShellVarContext all
  Pop $1
  Pop $0
  ClearErrors
!macroend
