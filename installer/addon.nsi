; The owner's add-on (scripts/addon.cjs), built on one PC and never published. It puts the owner's
; copy of Tasogare's app files (app.asar and app.asar.unpacked, built for the same version) into an
; installed public Tasogare, and keeps the public ones beside them as *.public. Nothing in the public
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

; The size of a file in bytes, or -1 when it can't be opened: it tells this add-on's own app files
; (as recorded in addon.txt) from the public ones.
!macro SizeOf FILE OUTVAR
  ClearErrors
  FileOpen $0 "${FILE}" r
  ${If} ${Errors}
    StrCpy ${OUTVAR} -1
  ${Else}
    FileSeek $0 0 END ${OUTVAR}
    FileClose $0
  ${EndIf}
!macroend

Section
  StrCpy $res "$INSTDIR\resources"
  ${IfNot} ${FileExists} "$INSTDIR\Tasogare.exe"
  ${OrIfNot} ${FileExists} "$res\app.asar"
    !insertmacro Stop 2
  ${EndIf}

  ; The version Tasogare.exe says it is.
  GetDLLVersion "$INSTDIR\Tasogare.exe" $1 $2
  IntOp $3 $1 >> 16
  IntOp $4 $1 & 0xFFFF
  IntOp $5 $2 >> 16
  ${If} "$3.$4.$5" != "${MAJOR}.${MINOR}.${PATCH}"
    !insertmacro Stop 3
  ${EndIf}

  ; Whether what is there now is this add-on's (run again) or the public app's. Only the public
  ; one is kept as *.public; an older *.public is from before an update and goes.
  StrCpy $6 0
  ${If} ${FileExists} "$res\addon.txt"
    FileOpen $0 "$res\addon.txt" r
    FileRead $0 $7
    FileClose $0
    !insertmacro SizeOf "$res\app.asar" $size
    ${If} $7 == "$size$\r$\n"
      StrCpy $6 1
    ${EndIf}
  ${EndIf}

  ; Set what is there aside first. Windows refuses to move files Tasogare has open.
  Delete "$res\app.asar.before"
  RMDir /r "$res\app.asar.unpacked.before"
  ClearErrors
  Rename "$res\app.asar" "$res\app.asar.before"
  ${If} ${Errors}
    !insertmacro Stop 4
  ${EndIf}
  ${If} ${FileExists} "$res\app.asar.unpacked\*.*"
    Rename "$res\app.asar.unpacked" "$res\app.asar.unpacked.before"
    ${If} ${Errors}
      Rename "$res\app.asar.before" "$res\app.asar"
      !insertmacro Stop 4
    ${EndIf}
  ${EndIf}

  ; Then write the add-on's.
  ClearErrors
  SetOutPath "$res"
  File "${FILES}\app.asar"
  ${IfNot} ${Errors}
    SetOutPath "$res\app.asar.unpacked"
    File /r "${FILES}\app.asar.unpacked\*.*"
  ${EndIf}
  ${If} ${Errors}
    ; Put back what was there.
    SetOutPath "$TEMP"
    Delete "$res\app.asar"
    RMDir /r "$res\app.asar.unpacked"
    ClearErrors
    Rename "$res\app.asar.before" "$res\app.asar"
    ${If} ${FileExists} "$res\app.asar.unpacked.before\*.*"
      Rename "$res\app.asar.unpacked.before" "$res\app.asar.unpacked"
    ${EndIf}
    ${If} ${Errors}
      !insertmacro Stop 6
    ${EndIf}
    !insertmacro Stop 5
  ${EndIf}
  SetOutPath "$TEMP"

  ; The public app's files are kept; an earlier add-on's aren't.
  ${If} $6 == 0
    Delete "$res\app.asar.public"
    RMDir /r "$res\app.asar.unpacked.public"
    Rename "$res\app.asar.before" "$res\app.asar.public"
    Rename "$res\app.asar.unpacked.before" "$res\app.asar.unpacked.public"
  ${Else}
    Delete "$res\app.asar.before"
    RMDir /r "$res\app.asar.unpacked.before"
  ${EndIf}

  ; The size of the add-on's app.asar, first, so a run after this knows it; then a word for a person.
  !insertmacro SizeOf "$res\app.asar" $size
  FileOpen $0 "$res\addon.txt" w
  FileWrite $0 "$size$\r$\n"
  FileWrite $0 "Tasogare Local extras ${VERSION}: your own copy's app files. The public ones are app.asar.public and app.asar.unpacked.public; a Tasogare update puts the public version back.$\r$\n"
  FileClose $0
  !insertmacro Stop 0
SectionEnd
