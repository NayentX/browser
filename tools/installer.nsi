Unicode true
!include MUI2.nsh
!include FileFunc.nsh
Name "Browser"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\Browser"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ICON "${SRC}/resources/app/icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Browser.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Korean"
!define UK "Software\Microsoft\Windows\CurrentVersion\Uninstall\Browser-nayent"
!macro CLOSED
  retry:
  IfFileExists "$INSTDIR\Browser.exe" 0 done
  ClearErrors
  FileOpen $0 "$INSTDIR\Browser.exe" a
  IfErrors 0 closeit
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Browser를 끄고 다시 시도해 주세요." IDRETRY retry
  Abort
  closeit:
  FileClose $0
  done:
!macroend
Section
  !insertmacro CLOSED
  RMDir /r "$INSTDIR\resources"
  SetOutPath "$INSTDIR"
  File /r "${SRC}/*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Browser.lnk" "$INSTDIR\Browser.exe"
  CreateShortcut "$DESKTOP\Browser.lnk" "$INSTDIR\Browser.exe"
  WriteRegStr HKCU "${UK}" "DisplayName" "Browser"
  WriteRegStr HKCU "${UK}" "DisplayVersion" "${VER}"
  WriteRegStr HKCU "${UK}" "DisplayIcon" "$INSTDIR\Browser.exe"
  WriteRegStr HKCU "${UK}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UK}" "NoModify" 1
  WriteRegDWORD HKCU "${UK}" "NoRepair" 1
SectionEnd
Section Uninstall
  !insertmacro CLOSED
  RMDir /r "$INSTDIR"
  Delete "$SMPROGRAMS\Browser.lnk"
  Delete "$DESKTOP\Browser.lnk"
  DeleteRegKey HKCU "${UK}"
SectionEnd
