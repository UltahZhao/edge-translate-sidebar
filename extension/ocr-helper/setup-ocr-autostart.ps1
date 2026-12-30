param(
  [ValidateSet('windows', 'rapidocr')]
  [string]$Target = 'windows',
  [switch]$Uninstall
)

# Optional convenience installer for the local OCR helpers.
# Installs a shortcut in the current user's Startup folder (hidden, no admin
# rights needed) and starts the helper immediately in the background.

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$startup = [Environment]::GetFolderPath('Startup')
$winLink = Join-Path $startup 'Translate Sidebar Windows OCR Helper.lnk'
$rapidLink = Join-Path $startup 'Translate Sidebar RapidOCR API.lnk'
$winScript = Join-Path $here 'windows-ocr-helper.ps1'

function Test-OcrUrl([string]$Url) {
  try {
    $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
    return ($response.StatusCode -ge 200 -and $response.StatusCode -lt 400)
  } catch {
    return $false
  }
}

if ($Uninstall) {
  foreach ($path in @($winLink, $rapidLink)) {
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
  }
  try {
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -like '*windows-ocr-helper.ps1*' -or $_.CommandLine -like '*rapidocr_api*' } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  } catch {
    # Best effort only.
  }
  try {
    Get-Process -Name 'rapidocr_api' -ErrorAction SilentlyContinue |
      Stop-Process -Force -ErrorAction SilentlyContinue
  } catch {
    # Best effort only.
  }
  Write-Host 'Removed Translate Sidebar OCR autostart shortcuts and stopped any running helper.'
  exit 0
}

$shell = New-Object -ComObject WScript.Shell

if ($Target -eq 'windows') {
  $shortcut = $shell.CreateShortcut($winLink)
  $shortcut.TargetPath = 'powershell.exe'
  $shortcut.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $winScript + '"'
  $shortcut.WorkingDirectory = $here
  $shortcut.WindowStyle = 7
  $shortcut.Description = 'Windows OCR helper for Translate Sidebar (runs hidden)'
  $shortcut.Save()

  if (-not (Test-OcrUrl 'http://127.0.0.1:17890/health')) {
    Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @(
      '-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $winScript + '"')
    )
    for ($i = 0; $i -lt 25; $i++) {
      Start-Sleep -Milliseconds 400
      if (Test-OcrUrl 'http://127.0.0.1:17890/health') { break }
    }
  }

  if (Test-OcrUrl 'http://127.0.0.1:17890/health') {
    Write-Host 'OK: Windows OCR helper is running now and will also start hidden at sign-in.'
    Write-Host 'You can now use Windows OCR in the Translate Sidebar screenshot tab.'
  } else {
    Write-Host 'An autostart shortcut was created, but the helper is not responding yet.'
    Write-Host 'Run start-windows-ocr.cmd once to see the error message.'
    exit 1
  }
  exit 0
}

# RapidOCR API
$command = Get-Command rapidocr_api -ErrorAction SilentlyContinue
if (-not $command) {
  Write-Host 'rapidocr_api was not found.'
  Write-Host 'Install Python 3.9+ from https://www.python.org/downloads/ and run in a terminal:'
  Write-Host '    pip install rapidocr_api'
  Write-Host 'Then run this installer again.'
  exit 1
}

$exe = $command.Source
$commandLine = "& '" + $exe + "' -ip 127.0.0.1 -p 9003"
$shortcut = $shell.CreateShortcut($rapidLink)
$shortcut.TargetPath = 'powershell.exe'
$shortcut.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command "' + $commandLine + '"'
$shortcut.WorkingDirectory = $here
$shortcut.WindowStyle = 7
$shortcut.Description = 'RapidOCR local API for Translate Sidebar (runs hidden)'
$shortcut.Save()

if (-not (Test-OcrUrl 'http://127.0.0.1:9003/docs')) {
  Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @(
    '-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-Command', $commandLine
  )
  for ($i = 0; $i -lt 80; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-OcrUrl 'http://127.0.0.1:9003/docs') { break }
  }
}

if (Test-OcrUrl 'http://127.0.0.1:9003/docs') {
  Write-Host 'OK: RapidOCR API is running now and will also start hidden at sign-in.'
  Write-Host 'In the Translate Sidebar OCR dropdown, choose RapidOCR.'
} else {
  Write-Host 'An autostart shortcut was created, but RapidOCR is not responding yet.'
  Write-Host 'First runs may need time to download models. Check with start-rapidocr-api.cmd once.'
  exit 1
}
exit 0
