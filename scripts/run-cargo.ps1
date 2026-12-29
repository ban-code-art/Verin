param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$CargoArgs
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$manifest = Join-Path $root 'src-tauri\Cargo.toml'

# Add Windows SDK x64 bin (for rc.exe) if available
$sdkBin = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1
if ($sdkBin -and ($env:PATH -notlike "*$($sdkBin.FullName)*")) {
  $env:PATH = "$($sdkBin.FullName);$env:PATH"
}

$hasMsvcLink = $null -ne (Get-Command link.exe -ErrorAction SilentlyContinue)
if ($hasMsvcLink) {
  & cargo @CargoArgs --manifest-path $manifest
  exit $LASTEXITCODE
}

# Fallback to installed stable-x86_64-pc-windows-gnu + Zig C compiler / GNU dlltool + Windows SDK rc/cvtres shims
$shimDir = Join-Path $root '.build\shims'
if ((Test-Path $shimDir) -and ($env:PATH -notlike "*$shimDir*")) {
  $env:PATH = "$shimDir;$env:PATH"
}
$env:CC_x86_64_pc_windows_gnu = Join-Path $shimDir 'zig-cc.exe'
$env:AR_x86_64_pc_windows_gnu = Join-Path $root 'scripts\zig-ar.cmd'
$ErrorActionPreference = 'Continue'
& cargo +stable-x86_64-pc-windows-gnu @CargoArgs --manifest-path $manifest
exit $LASTEXITCODE
