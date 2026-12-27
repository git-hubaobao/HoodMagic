Unicode true
Name "HoodMagic Preview"
OutFile "${SETUP_EXE}"
InstallDir "$LOCALAPPDATA\Programs\HoodMagic Preview"
RequestExecutionLevel user
SetCompressor /SOLID zlib
ShowInstDetails show
!include "MUI2.nsh"
!include "x64.nsh"
!define PRODUCT_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\HoodMagicPreview"
!define MUI_ABORTWARNING
!define MUI_ICON "${PRODUCT_ICON}"
!define MUI_WELCOMEPAGE_TEXT "This unsigned Windows x64 preview needs an internet connection to download and verify its pinned runtimes from GitHub, npm and python.org.$\r$\n$\r$\nUninstall any previous HoodMagic Preview before continuing. Your HoodMagic documents and settings will be kept."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

Section "HoodMagic Preview"
  SetRegView 64
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "HoodMagic Preview requires Windows x64." /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
  ReadRegStr $0 HKCU "${PRODUCT_KEY}" "InstallLocation"
  ${If} $0 != ""
    MessageBox MB_ICONSTOP "Uninstall the previous HoodMagic Preview first." /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "install-runtime.ps1"
  File "runtime-lock.json"
  SetOutPath "$PLUGINSDIR\payload"
  File /r "${PAYLOAD}\*"
  DetailPrint "Downloading and verifying the runtimes (this may take several minutes)..."
  ; NSIS starts as a 32-bit process; Sysnative selects the native Windows PowerShell and system tools.
  nsExec::ExecToStack '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\install-runtime.ps1" -Destination "$INSTDIR\." -ArchiveDirectory "$EXEDIR\runtimes\."'
  Pop $0
  Pop $1
  DetailPrint "$1"
  ${If} $0 != "0"
    GetTempFileName $2
    FileOpen $3 $2 w
    FileWrite $3 "HoodMagic Setup runtime step exited with $0.$\r$\n$1"
    FileClose $3
    MessageBox MB_ICONSTOP "Installation failed. Check your access to GitHub, npm and python.org and see the log at $2. If the destination already exists, uninstall or choose a different, nonexistent destination with /D=." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  SetOutPath "$INSTDIR\app"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\HoodMagic Preview.lnk" "$INSTDIR\app\HoodMagic.exe" "" "$INSTDIR\app\resources\icon.ico"
  WriteRegStr HKCU "${PRODUCT_KEY}" "DisplayName" "HoodMagic Preview"
  WriteRegStr HKCU "${PRODUCT_KEY}" "DisplayVersion" "${PRODUCT_VERSION}"
  WriteRegStr HKCU "${PRODUCT_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${PRODUCT_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${PRODUCT_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${PRODUCT_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetRegView 64
  ReadRegStr $0 HKCU "${PRODUCT_KEY}" "InstallLocation"
  ${If} $0 == ""
  ${OrIf} $0 != $INSTDIR
    SetErrorLevel 1
    Abort
  ${EndIf}
  SetOutPath "$TEMP"
  ; Only remove the Setup-owned program directory; never touch the user profile.
  RMDir /r "$INSTDIR\app"
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "Close HoodMagic and retry uninstalling." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  Delete "$SMPROGRAMS\HoodMagic Preview.lnk"
  DeleteRegKey HKCU "${PRODUCT_KEY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
