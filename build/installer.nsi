Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma
!include "MUI2.nsh"
Name "量化工作台 · 模拟版 2.4.0"
OutFile "..\release\QuantWorkstationPaper-2.4.0-Setup-x64.exe"
!include "FileFunc.nsh"
InstallDir "$PROFILE\QuantWorkstationPaper"
Function .onInit
  ; An explicit /D= path always wins.
  StrCmp $INSTDIR "$PROFILE\QuantWorkstationPaper" 0 done
  ${GetDrives} "HDD" FirstDataDrive
  done:
FunctionEnd

Function FirstDataDrive
  StrCpy $1 $WINDIR 3
  StrCmp $9 $1 skip
  StrCpy $INSTDIR "$9QuantWorkstationPaper"
  Push "StopGetDrives"
  Return
  skip:
  Push "Continue"
FunctionEnd
!insertmacro MUI_PAGE_WELCOME
!define MUI_DIRECTORYPAGE_TEXT_TOP "请选择安装文件夹。建议选择空间充足的非系统盘独立目录。每个新版本使用独立的空账本。相同版本重装保留进度。"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Section
  IfFileExists "$INSTDIR\QuantWorkstationPaper.exe" install
  FindFirst $0 $1 "$INSTDIR\*"
  dircheck:
  StrCmp $1 "" emptydir
  StrCmp $1 "." nextfile
  StrCmp $1 ".." nextfile
  FindClose $0
  MessageBox MB_OK|MB_ICONEXCLAMATION "请为模拟版选择一个空文件夹。" /SD IDOK
  Abort
  nextfile:
  FindNext $0 $1
  Goto dircheck
  emptydir:
  FindClose $0
  install:
  SetOutPath "$INSTDIR"
  File /r "..\release\QuantWorkstationPaper-win32-x64\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfSilent done
  CreateShortcut "$SMPROGRAMS\量化工作台 模拟版.lnk" "$INSTDIR\QuantWorkstationPaper.exe"
  CreateShortcut "$DESKTOP\量化工作台 模拟版.lnk" "$INSTDIR\QuantWorkstationPaper.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\QuantWorkstationPaper" "DisplayName" "量化工作台 模拟版"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\QuantWorkstationPaper" "DisplayVersion" "2.4.0"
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
