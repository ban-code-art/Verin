param(
  [ValidateSet('debug', 'release')]
  [string]$Profile = 'debug'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$targetDir = Join-Path $root "src-tauri\target\$Profile"

if (-not (Test-Path $targetDir)) {
  throw "Target directory not found: $targetDir (run scripts\run-cargo.ps1 build first)"
}

$dll = Get-ChildItem (Join-Path $root "src-tauri\target\$Profile\build\webview2-com-sys*") -Recurse -Filter "WebView2Loader.dll" -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -match '\\x64\\' } |
  Select-Object -First 1

if (-not $dll) {
  $dll = Get-ChildItem "$env:USERPROFILE\.cargo\registry\src" -Recurse -Filter "WebView2Loader.dll" -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\x64\\' } |
    Select-Object -First 1
}

if (-not $dll) {
  throw "WebView2Loader.dll (x64) not found in target or cargo registry"
}

$dest = Join-Path $targetDir "WebView2Loader.dll"
Copy-Item -Path $dll.FullName -Destination $dest -Force
Write-Output "Copied WebView2Loader.dll -> $dest"
