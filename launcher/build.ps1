# Baut das fertige Windows-Paket: release\RORM-Online\ (+ Zip)
#   RORM Online.exe (Launcher), server\RORM-Server.exe, melonDS\, mod\net.elf, LICENSE, Lies-mich
# Voraussetzung: Python 3.11+ und Internet (Pakete + melonDS-Download)
param([string]$Version = "", [switch]$OwnBootloader)
# -OwnBootloader: PyInstaller-Starter selbst aus dem Quellcode kompilieren (braucht einen C-Compiler, z. B. Visual Studio
# Build Tools). Der vorgefertigte Starter steckt auch in Schadsoftware und wird deshalb oft von Virenscannern gemeldet.
$ErrorActionPreference = "Stop"
$here = $PSScriptRoot; $repo = Split-Path $here -Parent
# ohne -Version: die Version aus main.py (VERSION = "...")
if (-not $Version) { $Version = (Select-String -Path (Join-Path $here "main.py") -Pattern '^VERSION = "(.+)"').Matches[0].Groups[1].Value }
Set-Location $here
function Run($exe, [string[]]$a) { & $exe @a; if ($LASTEXITCODE -ne 0) { throw "$exe $($a -join ' ') fehlgeschlagen ($LASTEXITCODE)" } }

# passendes Python (3.11+) suchen: zuerst der Python-Starter "py", dann "python"
$py = $null; $pyArgs = @()
foreach ($c in @(@("py", "-3.13"), @("py", "-3.12"), @("py", "-3.11"), @("python"))) {
    $exe = $c[0]; $pre = @($c | Select-Object -Skip 1)
    if (-not (Get-Command $exe -ErrorAction SilentlyContinue)) { continue }
    & $exe @pre -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)" 2>$null
    if ($LASTEXITCODE -eq 0) { $py = $exe; $pyArgs = $pre; break }
}
if (-not $py) {
    $found = (& python --version 2>&1) -join " "
    throw "Python 3.11 oder neuer fehlt (gefunden: $found). Installieren: winget install Python.Python.3.12  (oder python.org), dann neu starten."
}
Write-Host "Python: $py $pyArgs ($(& $py @pyArgs --version))"
if (Test-Path ".venv") {
    & ".venv\Scripts\python.exe" -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)" 2>$null
    if ($LASTEXITCODE -ne 0) { Write-Host "Alte .venv (Python < 3.11) wird neu angelegt"; Remove-Item -Recurse -Force ".venv" }
}
if (-not (Test-Path ".venv")) { Run $py ($pyArgs + @("-m", "venv", ".venv")) }
$vpy = Join-Path $here ".venv\Scripts\python.exe"
Run $vpy @("-m", "pip", "install", "--upgrade", "pip", "-q")
Run $vpy @("-m", "pip", "install", "-q", "pywebview", "pysdl2", "pysdl2-dll", "certifi")
if ($OwnBootloader) {
    Write-Host "PyInstaller mit eigenem Starter (Bootloader) aus dem Quellcode ..."
    $env:PYINSTALLER_COMPILE_BOOTLOADER = "1"
    Run $vpy @("-m", "pip", "install", "--force-reinstall", "--no-binary", "pyinstaller", "--no-cache-dir", "pyinstaller")
    Remove-Item Env:PYINSTALLER_COMPILE_BOOTLOADER
} else {
    Run $vpy @("-m", "pip", "install", "-q", "pyinstaller")
}

# Launcher (Ordner-Build: weniger Fehlalarme von Virenscannern als eine Einzeldatei)
Run $vpy @("-m", "PyInstaller", "--noconfirm", "--clean", "--windowed", "--name", "RORM Online",
    "--icon", "assets\icon.ico", "--add-data", "ui;ui", "--add-data", "assets\melonDS.default.toml;assets",
    "--add-data", "core\patch_rom.py;core", "--add-data", "core\blzlib.py;core", "--collect-all", "sdl2dll",
    "--hidden-import", "certifi", "--collect-data", "certifi",
    "--distpath", "dist", "--workpath", "build", "main.py")
# Server (ebenfalls Ordner-Build, eigener Unterordner)
Run $vpy @("-m", "PyInstaller", "--noconfirm", "--clean", "--console", "--name", "RORM-Server",
    "--hidden-import", "certifi", "--collect-data", "certifi",
    "--icon", "assets\icon.ico", "--distpath", "dist", "--workpath", "build", (Join-Path $repo "server\server.py"))

& (Join-Path $here "get_melonds.ps1")

$out = Join-Path $here "release\RORM-Online"
if (Test-Path (Join-Path $here "release")) { Remove-Item -Recurse -Force (Join-Path $here "release") }
New-Item -ItemType Directory -Force -Path $out | Out-Null
Copy-Item -Recurse -Force "dist\RORM Online\*" $out
New-Item -ItemType Directory -Force -Path (Join-Path $out "server"), (Join-Path $out "mod"), (Join-Path $out "melonDS") | Out-Null
Copy-Item -Recurse -Force "dist\RORM-Server\*" (Join-Path $out "server")
Copy-Item -Force (Join-Path $repo "patch\net.elf") (Join-Path $out "mod")
Copy-Item -Recurse -Force "melonDS\*" (Join-Path $out "melonDS") -Exclude "melonDS.toml", "*.sav", "*.ml*"
Copy-Item -Force (Join-Path $repo "LICENSE") (Join-Path $out "LICENSE.txt")
# .NET darf die mitgelieferte Python.Runtime.dll auch laden, wenn die Dateien aus dem Internet stammen
Set-Content -Path (Join-Path $out "RORM Online.exe.config") -Encoding UTF8 -Value @'
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <runtime>
    <loadFromRemoteSources enabled="true"/>
  </runtime>
</configuration>
'@
Copy-Item -Force (Join-Path $here "release_readme.txt") (Join-Path $out "README.txt")
Set-Content -Path (Join-Path $out "VERSION.txt") -Value $Version
$zip = Join-Path $here "release\RORM-Online-$Version-windows.zip"
Compress-Archive -Path $out -DestinationPath $zip -Force
Write-Host ""
Write-Host "Fertig: $out"
Write-Host "       $zip"
