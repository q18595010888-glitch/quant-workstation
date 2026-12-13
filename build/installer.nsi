Unicode true
Name "量化工作台"
OutFile "量化工作台-安装包-持仓表头与策略导入.exe"
InstallDir "$LOCALAPPDATA\QuantWorkstation"
RequestExecutionLevel user
SetCompressor /SOLID lzma

Page directory
Page instfiles

UninstPage uninstConfirm
UninstPage instfiles

Section
  SetOutPath "$INSTDIR"
  File /r "..\release\QuantWorkstation-win32-x64\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\量化工作台.lnk" "$INSTDIR\QuantWorkstation.exe"
SectionEnd

Section "Uninstall"
  Delete "$SMPROGRAMS\量化工作台.lnk"
  RMDir /r "$INSTDIR"
SectionEnd
