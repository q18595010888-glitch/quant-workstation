@echo off
setlocal
"%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /reference:System.Net.Http.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /out:Quant-NetCheck.exe "%~dp0NetCheck.cs"
exit /b %errorlevel%
