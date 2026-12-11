param([string]$PlaywrightModule, [switch]$Render, [switch]$InstanceFilm)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$app = Join-Path $root 'apps/video-tool'
$buildParent = Join-Path $root 'tmp/canvas-template-acceptance'
$build = Join-Path $buildParent ('build-' + [guid]::NewGuid().ToString('N').Substring(0, 12))
New-Item -ItemType Directory -Path $build | Out-Null
Copy-Item -LiteralPath (Join-Path $app 'package.json') -Destination $build
New-Item -ItemType Junction -Path (Join-Path $build 'node_modules') -Target (Join-Path $app 'node_modules') | Out-Null

# All cold launches share this private build. Concurrent builds in apps/video-tool/out
# cannot replace its Main chunks, preload, or Renderer assets.
Push-Location -LiteralPath $root
try {
    $buildLog = Join-Path $build 'build.log'
    pnpm --filter video-tool exec electron-vite build --config electron.vite.config.ts --outDir (Join-Path $build 'out') *> $buildLog
    if ($LASTEXITCODE -ne 0) {
        Get-Content -LiteralPath $buildLog -Tail 40
        exit $LASTEXITCODE
    }
    $acceptanceArgs = @("--app-dir=$build")
    if ($PlaywrightModule) { $acceptanceArgs += "--playwright-module=$PlaywrightModule" }
    if ($Render) { $acceptanceArgs += '--render' }
    if ($InstanceFilm) { $acceptanceArgs += '--instance-film' }
    node (Join-Path $PSScriptRoot 'canvas-template-app-acceptance.cjs') @acceptanceArgs
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
