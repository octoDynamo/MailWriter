@echo off
setlocal
set "UI_DIR=%~dp0ui"
set "PORT=8765"
set "LT_PORT=8081"
set "LT_DIR=%~dp0tools\languagetool"

if /i "%~1"=="cli" (
  ollama run mail-writer --think=false
  exit /b
)

if /i "%~1"=="profil" (
  start "" notepad "%~dp0profil.txt"
  echo.
  echo  Remplissez votre profil dans le Bloc-notes, enregistrez avec Ctrl+S,
  echo  puis revenez ici pour mettre a jour le modele.
  echo  Astuce : vous pouvez aussi le modifier dans la page, bouton "Mon profil".
  echo.
  pause
  python "%~dp0build_model.py"
  exit /b
)

if /i "%~1"=="install" (
  rem Readers for the Documents tab (PDF, Word, Excel, PowerPoint) and its search model
  python -m pip install -r "%~dp0requirements.txt"
  ollama pull bge-m3
  exit /b
)

if /i "%~1"=="update" (
  python "%~dp0build_model.py"
  exit /b
)

if /i "%~1"=="stop" (
  for %%P in (%PORT% %LT_PORT%) do (
    for /f "tokens=5" %%p in ('netstat -ano ^| findstr /c:"127.0.0.1:%%P" ^| findstr LISTENING') do taskkill /pid %%p /f >nul
  )
  echo Mail Writer stopped.
  exit /b
)

rem Make sure Ollama is running
curl -s -o nul http://127.0.0.1:11434/api/version || (
  start "" "%LOCALAPPDATA%\Programs\Ollama\ollama app.exe"
  ping -n 5 127.0.0.1 >nul
)

rem Search model for the Documents tab, downloaded once in the background
ollama list | findstr /i /c:"bge-m3" >nul || start "" /min ollama pull bge-m3

rem Grammar checker (LanguageTool), local only, in the background
if exist "%LT_DIR%\languagetool-server.jar" (
  netstat -ano | findstr /c:"127.0.0.1:%LT_PORT%" | findstr LISTENING >nul || (
    start "" javaw -Xmx1g -cp "%LT_DIR%\languagetool-server.jar" org.languagetool.server.HTTPServer --port %LT_PORT%
  )
)

rem Serve the UI on 127.0.0.1 only (reachable from this PC only), in the background
netstat -ano | findstr /c:"127.0.0.1:%PORT%" | findstr LISTENING >nul || (
  start "" pythonw "%~dp0serve.py" %PORT%
  ping -n 3 127.0.0.1 >nul
)

start "" "http://127.0.0.1:%PORT%/"
