; The owner's add-on (scripts/addon.cjs), built on one PC and never published. It puts the owner's
; copy of Tasogare's app files (app.asar and app.asar.unpacked, built for the same version) into an
; installed public Tasogare, and keeps the public ones beside them as *.public on first install or in a fresh extras-N folder. Nothing in the public
; app is switched on: what it brings is its own. setup.exe runs it silently with /D=<the folder> and
; has checked the same things first; the code it ends with says why it stopped:
;   0 done, 2 no Tasogare there, 3 another version, 4 Tasogare is open,
;   5 couldn't write, and everything is as it was, 6 couldn't write, and not all could be put back.
;
; makensis /DVERSION=2.5.0 /DMAJOR=2 /DMINOR=5 /DPATCH=0 /DFILES=<folder with app.asar> /DOUT=<exe> addon.nsi

Unicode true
SilentInstall silent
RequestExecutionLevel user
Name "Tasogare Local extras"
OutFile "${OUT}"
!include LogicLib.nsh

VIProductVersion "${MAJOR}.${MINOR}.${PATCH}.0"
VIAddVersionKey "ProductName" "Tasogare Local extras"
VIAddVersionKey "FileDescription" "Tasogare Local extras"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

Var res
Var size

Function Done
  ; The code is on the stack.
  Exch $0
  SetErrorLevel $0
  Quit
FunctionEnd

!macro Stop CODE
  Push ${CODE}
  Call Done
!macroend

; Record the new size for compatibility only. Never decide ownership by size.
!macro SizeOf FILE OUTVAR
  ClearErrors
  FileOpen $0 "${FILE}" r
  ${If} ${Errors}
    StrCpy ${OUTVAR} -1
  ${Else}
    FileSeek $0 0 END ${OUTVAR}
    IfErrors 0 +2
    StrCpy ${OUTVAR} -1
    FileClose $0
  ${EndIf}
!macroend

!include FileFunc.nsh
Var stage
Var prior
Var priorTree
Var hadNote
Var n

; Every part must be there as an ordinary folder on a local drive: a missing one, a link or an
; access failure stops it with 2. That includes app.asar.unpacked, which an installed Tasogare always
; has, as its database driver lives there.
; Inspect parents first so that a link never sends the next query elsewhere.
Function CheckFolder
  Exch $0
  Push $1
  Push $2
  StrLen $1 $0
  IntCmp $1 3 drive invalid parent
  drive:
    StrCpy $2 $0 2 1
    StrCmp $2 ":\" 0 invalid
    System::Call 'kernel32::GetDriveTypeW(w r0) i .r1'
    StrCmp $1 3 done
    StrCmp $1 2 done invalid
  parent:
    IntCmp $1 225 invalid 0 invalid
    ${GetParent} "$0" $2
    StrCmp $2 "" invalid
    StrCmp $2 $0 invalid
    StrLen $1 $2
    StrCmp $1 2 0 +2
    StrCpy $2 "$2\"
    Push $2
    Call CheckFolder
    System::Call 'kernel32::GetFileAttributesW(w r0) i .r1'
    StrCmp $1 -1 invalid
    IntOp $1 $1 & 0x410
    StrCmp $1 16 done invalid
  invalid:
    !insertmacro Stop 2
  done:
    Pop $2
    Pop $1
    Pop $0
FunctionEnd

!macro MoveChecked FROM TO FAILURE
  ClearErrors
  Rename "${FROM}" "${TO}"
  IfErrors ${FAILURE}
!macroend

; Never try to restore over a file that is still in use. Try every reverse
; operation even after a failure, then tell the caller when repair is needed.
!macro PutBack FROM TO
  ClearErrors
  Rename "${FROM}" "${TO}"
  IfErrors 0 +2
  StrCpy $9 6
!macroend

Section
  StrCpy $res "$INSTDIR\resources"
  Push "$res\app.asar.unpacked"
  Call CheckFolder
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\Tasogare.exe") i .r1'
  IntOp $1 $1 & 0x410
  StrCmp $1 0 0 invalid
  System::Call 'kernel32::GetFileAttributesW(w "$res\app.asar") i .r1'
  IntOp $1 $1 & 0x410
  StrCmp $1 0 0 invalid
  ClearErrors
  GetDLLVersion "$INSTDIR\Tasogare.exe" $1 $2
  IfErrors invalid
  IntOp $3 $1 >> 16
  IntOp $4 $1 & 0xFFFF
  IntOp $5 $2 >> 16
  StrCmp "$3.$4.$5" "${MAJOR}.${MINOR}.${PATCH}" 0 versionMismatch
  IntOp $5 $2 & 0xFFFF
  StrCmp $5 0 0 versionMismatch

  StrCpy $hadNote 0
  System::Call 'kernel32::GetFileAttributesW(w "$res\addon.txt") i .r1 ?e'
  Pop $2
  StrCmp $1 -1 noMarker
  IntOp $1 $1 & 0x410
  StrCmp $1 0 0 invalid
  StrCpy $hadNote 1
  Goto reserve
  noMarker:
    StrCmp $2 2 0 invalid

  ; Reserve a new directory on the same volume. Never reuse an unfinished
  ; transaction. Keep previous contents together for manual inspection: nothing here deletes them,
  ; and the add-on's last words say where they are (installer/ui/index.html, setup.cpp).
  reserve:
    StrCpy $n 0
  again:
    IntOp $n $n + 1
    IntCmp $n 1000 stageFailed 0 stageFailed
    StrCpy $stage "$res\extras-$n"
    System::Call 'kernel32::CreateDirectoryW(w "$stage", p 0) i .r1 ?e'
    Pop $2
    StrCmp $1 1 reserved
    StrCmp $2 183 again stageFailed
  reserved:
    StrCpy $prior "$stage\previous.asar"
    StrCpy $priorTree "$stage\previous.asar.unpacked"
    StrCmp $hadNote 1 prepare
    ; Only first deployment with both slots free gets the familiar names.
    System::Call 'kernel32::GetFileAttributesW(w "$res\app.asar.public") i .r1 ?e'
    Pop $2
    StrCmp $1 -1 0 prepare
    StrCmp $2 2 0 prepare
    System::Call 'kernel32::GetFileAttributesW(w "$res\app.asar.unpacked.public") i .r1 ?e'
    Pop $2
    StrCmp $1 -1 0 prepare
    StrCmp $2 2 0 prepare
    StrCpy $prior "$res\app.asar.public"
    StrCpy $priorTree "$res\app.asar.unpacked.public"

  prepare:
    ClearErrors
    SetOutPath "$stage"
    IfErrors stageFailed
    File "${FILES}\app.asar"
    IfErrors stageFailed
    SetOutPath "$stage\app.asar.unpacked"
    IfErrors stageFailed
    File /r "${FILES}\app.asar.unpacked\*.*"
    IfErrors stageFailed
    SetOutPath "$stage"
    IfErrors stageFailed
    !insertmacro SizeOf "$stage\app.asar" $size
    IntCmp $size 0 stageFailed stageFailed 0
    ClearErrors
    FileOpen $0 "$stage\addon.txt" w
    IfErrors stageFailed
    FileWrite $0 "$size$\r$\n"
    FileWrite $0 "Tasogare Local extras ${VERSION}. Previous app files: $prior and $priorTree.$\r$\n"
    IfErrors noteFailed
    FileClose $0
    IfErrors stageFailed
    ; Put the new executable archive in place last.
    StrCpy $9 4
    !insertmacro MoveChecked "$res\app.asar" "$prior" failed
    !insertmacro MoveChecked "$res\app.asar.unpacked" "$priorTree" restoreArchive
    StrCpy $9 5
    StrCmp $hadNote 0 installTree
    !insertmacro MoveChecked "$res\addon.txt" "$stage\previous.txt" restoreTree
  installTree:
    !insertmacro MoveChecked "$stage\app.asar.unpacked" "$res\app.asar.unpacked" restoreNote
    !insertmacro MoveChecked "$stage\addon.txt" "$res\addon.txt" returnTree
    !insertmacro MoveChecked "$stage\app.asar" "$res\app.asar" returnNote
    !insertmacro Stop 0

  returnNote:
    !insertmacro PutBack "$res\addon.txt" "$stage\addon.txt"
  returnTree:
    !insertmacro PutBack "$res\app.asar.unpacked" "$stage\app.asar.unpacked"
  restoreNote:
    StrCmp $hadNote 0 restoreTree
    !insertmacro PutBack "$stage\previous.txt" "$res\addon.txt"
  restoreTree:
    !insertmacro PutBack "$priorTree" "$res\app.asar.unpacked"
  restoreArchive:
    !insertmacro PutBack "$prior" "$res\app.asar"
  failed:
    !insertmacro Stop $9
  noteFailed:
    FileClose $0
  stageFailed:
    !insertmacro Stop 5
  invalid:
    !insertmacro Stop 2
  versionMismatch:
    !insertmacro Stop 3
SectionEnd
