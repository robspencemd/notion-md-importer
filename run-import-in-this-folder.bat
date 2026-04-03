@echo off
setlocal EnableExtensions

set "SOURCE_DIR=%~dp0"
if "%SOURCE_DIR:~-1%"=="\" set "SOURCE_DIR=%SOURCE_DIR:~0,-1%"

set "PROJECT_DIR=C:\Users\robsp\Documents\Codex\Notion MD Import"
set "NODE_EXE=C:\Program Files\nodejs\node.exe"
set "IMPORT_SCRIPT=%PROJECT_DIR%\dist\cli\index.js"
set "ENV_FILE=%PROJECT_DIR%\.env"
set "PARENT_PAGE_ID=%~1"

if not exist "%NODE_EXE%" (
  echo Node.js was not found at "%NODE_EXE%".
  echo Install Node.js or update NODE_EXE in this batch file.
  goto :finish
)

if not exist "%IMPORT_SCRIPT%" (
  echo The compiled importer was not found at "%IMPORT_SCRIPT%".
  echo Run "npm run build" in "%PROJECT_DIR%" first.
  goto :finish
)

if not defined PARENT_PAGE_ID (
  if exist "%ENV_FILE%" (
    for /f "usebackq tokens=1,* delims==" %%A in (`findstr /b /c:"NOTION_DATA_SOURCE_ID=" "%ENV_FILE%"`) do (
      set "PARENT_PAGE_ID=%%B"
    )
  )
)

if not defined PARENT_PAGE_ID (
  if exist "%ENV_FILE%" (
    for /f "usebackq tokens=1,* delims==" %%A in (`findstr /b /c:"NOTION_PARENT_PAGE_ID=" "%ENV_FILE%"`) do (
      set "PARENT_PAGE_ID=%%B"
    )
  )
)

if not defined PARENT_PAGE_ID (
  echo Could not find NOTION_DATA_SOURCE_ID or NOTION_PARENT_PAGE_ID.
  echo Add it to "%ENV_FILE%" or pass it as the first argument to this batch file.
  goto :finish
)

echo Import root: "%SOURCE_DIR%"
echo Target data source: %PARENT_PAGE_ID%
echo.

pushd "%PROJECT_DIR%"
"%NODE_EXE%" "%IMPORT_SCRIPT%" import --root "%SOURCE_DIR%" --data-source "%PARENT_PAGE_ID%"
set "IMPORT_EXIT=%ERRORLEVEL%"
popd

echo.
if "%IMPORT_EXIT%"=="0" (
  echo Import finished successfully.
) else (
  echo Import failed with exit code %IMPORT_EXIT%.
)

:finish
echo.
pause
endlocal
