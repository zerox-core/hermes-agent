# Run in a child pwsh process. This build is local to the supplied Hermes runtime.
param(
    [Parameter(Mandatory)][string]$PythonExe,
    [Parameter(Mandatory)][string]$PreviewHome
)
$ErrorActionPreference = 'Stop'
$preview = [IO.Path]::GetFullPath($PreviewHome)
if (Test-Path -LiteralPath $preview) {
    if (Get-ChildItem -LiteralPath $preview -Force | Select-Object -First 1) {
        throw 'Use a new, empty preview home.'
    }
} else {
    New-Item -ItemType Directory -Path $preview | Out-Null
}
$env:HERMES_PREVIEW_HOME = $preview
$env:HERMES_PREVIEW_REPO = (Resolve-Path -LiteralPath "$PSScriptRoot/../..").Path
$env:HERMES_PREVIEW_PYTHON = (Resolve-Path -LiteralPath $PythonExe).Path
$env:TAURI_CONFIG = '{"identifier":"core.zerox.hermes.assistant.dev","productName":"Hermes Assistant Dev","app":{"windows":[{"title":"Hermes · 私人助手测试版","width":1220,"height":780,"minWidth":380,"minHeight":580,"center":true}]}}'
Push-Location $PSScriptRoot
try {
    pnpm test
    if ($LASTEXITCODE) { throw 'Frontend tests failed.' }
    pnpm build
    if ($LASTEXITCODE) { throw 'Frontend build failed.' }
    Set-Location -LiteralPath "$PSScriptRoot/src-tauri"
    cargo test --locked --lib --features private-preview
    if ($LASTEXITCODE) { throw 'Native tests failed.' }
    cargo build --locked --features private-preview
    if ($LASTEXITCODE) { throw 'Preview build failed.' }
    Get-Item -LiteralPath 'target/debug/hermes-assistant.exe'
} finally {
    Pop-Location
}
