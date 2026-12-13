Unicode true
!include "MUI2.nsh"
Name "量化工作台 · 模拟版 0.2.0"
OutFile "..\release\QuantWorkstationPaper-0.2.0-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\QuantWorkstationPaper"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Section
  SetOutPath "$INSTDIR"
  File /r "..\release\QuantWorkstationPaper-win32-x64\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfSilent done
  CreateShortcut "$SMPROGRAMS\量化工作台 模拟版.lnk" "$INSTDIR\QuantWorkstationPaper.exe"
  CreateShortcut "$DESKTOP\量化工作台 模拟版.lnk" "$INSTDIR\QuantWorkstationPaper.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\QuantWorkstationPaper" "DisplayName" "量化工作台 模拟版"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\QuantWorkstationPaper" "DisplayVersion" "0.2.0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\QuantWorkstationPaper" "DisplayIcon" "$INSTDIR\QuantWorkstationPaper.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\QuantWorkstationPaper" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  done:
SectionEnd

Section "Uninstall"
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\QuantWorkstationPaper" "DisplayIcon"
  StrCmp $0 "$INSTDIR\QuantWorkstationPaper.exe" 0 files
  Delete "$SMPROGRAMS\量化工作台 模拟版.lnk"
  Delete "$DESKTOP\量化工作台 模拟版.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\QuantWorkstationPaper"
  files:
  !include "..\release\uninstall.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
