@echo off
cd /d "%~dp0"
title BINGO COMUNITARIO - Servidor Central
color 0A

echo ===================================================
echo     SISTEMA DE BINGO COMUNITARIO - INICIO RAPIDO
echo ===================================================
echo.

:: Verificar si Node.js esta instalado
node -v >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR FATAL] Node.js no esta instalado en este computador.
    echo Por favor, descarga e instala Node.js desde: https://nodejs.org/
    echo Instala la version "LTS" y dale "Siguiente" a todo.
    echo.
    pause
    exit
)

echo [1/3] Verificando e instalando componentes (Esto puede tardar un poco la primera vez)...
call npm install

echo.
echo [2/3] Encendiendo el Cerebro del Bingo...
:: Abre el servidor en una ventana nueva
start "SERVIDOR BINGO (NO CERRAR)" cmd /c "npm run dev"

echo Esperando a que el motor arranque...
timeout /t 5 /nobreak >nul

echo.
echo [3/3] Abriendo tu Tablero de Administrador...
start http://localhost:3000

echo.
echo ===================================================
echo   CREANDO PUENTE SEGURO PARA LOS CELULARES
echo ===================================================
echo.
echo ATENCION: El programa generara el enlace publico ahora.
echo Manten esta ventana y la otra ventana negra ABIERTAS durante todo el evento.
echo Si las cierras, el sistema se apagara y los celulares perderan conexion.
echo.
echo Iniciando puente...
call npx -y cloudflared tunnel --url http://localhost:3000

pause
