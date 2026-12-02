@echo off
chcp 65001 >nul
title Phototo - Galerie et Studio IA
cd /d "%~dp0"

:: Ajoute le dossier tools\ et la racine au PATH (ExifTool / FFmpeg locaux)
set "PATH=%~dp0tools;%~dp0;%LOCALAPPDATA%\Microsoft\WinGet\Links;%PATH%"

:: Active l'environnement virtuel .venv s'il existe
if exist ".venv\Scripts\activate.bat" (
    call .venv\Scripts\activate.bat
)

:: Verifie uniquement le socle web minimal (l'IA, ExifTool et FFmpeg se gerent dans Parametres)
python -c "import fastapi, uvicorn, jinja2, multipart, pydantic, cv2, PIL, blake3, imagehash, exiftool, timezonefinder, sklearn" >nul 2>&1
if errorlevel 1 (
    echo ====================================================================
    echo   Installation du socle Python minimal (setup\requirements-core.txt)
    echo ====================================================================
    python -m pip install -r setup\requirements-core.txt
    if errorlevel 1 (
        echo [ERREUR] Echec de l'installation des dependances de base.
        pause
        exit /b 1
    )
)

echo.
echo ====================================================================
echo   Demarrage de Phototo sur http://127.0.0.1:8000
echo ====================================================================
start "" "http://127.0.0.1:8000"
python main.py
pause
