param([string]$Key = "$HOME\.tauri\verin-updater\verin.key")

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$config = Get-Content src-tauri/tauri.conf.json -Raw | ConvertFrom-Json
$v = $config.version
if ((Get-Content "$Key.pub" -Raw).Trim() -cne $config.plugins.updater.pubkey) {
  throw 'The signing key does not match the pinned updater public key.'
}
if ((Get-Content package.json -Raw | ConvertFrom-Json).version -ne $v -or
    (Get-Content src-tauri/Cargo.toml) -notcontains "version = `"$v`"") {
  throw 'Version mismatch'
}
$out = 'src-tauri/target/release'
if ((Get-Item "$out/floattodo.exe").VersionInfo.ProductVersion -ne $v) {
  throw 'Build the matching Windows x64 release first.'
}
& "$PSScriptRoot/copy-webview2-dll.ps1" -Profile release
$overlay = '{"bundle":{"resources":{"target/release/WebView2Loader.dll":"WebView2Loader.dll"}}}'
pnpm exec tauri bundle -b nsis --ci --no-binary-patching -c $overlay
if ($LASTEXITCODE) { throw 'Bundle failed' }
$name = "Verin_${v}_x64-setup.exe"
$dir = "$out/bundle/nsis"
pnpm exec tauri signer sign -f $Key --app-version $v "$dir/$name"
if ($LASTEXITCODE) { throw 'Signing failed' }
@{
  version = $v
  pub_date = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
  platforms = @{
    'windows-x86_64' = @{
      url = "https://github.com/ban-code-art/Verin/releases/download/v$v/$name"
      signature = (Get-Content "$dir/$name.sig" -Raw).Trim()
    }
  }
} | ConvertTo-Json -Depth 5 | Set-Content "$dir/latest.json" -Encoding utf8NoBOM
