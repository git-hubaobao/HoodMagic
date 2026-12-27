param(
  [Parameter(Mandatory = $true)][string]$Destination,
  [Parameter(Mandatory = $true)][string]$ArchiveDirectory,
  [switch]$PythonOnly
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Assert-RuntimeDigest([string]$Path, [string]$Digest, [string]$Label) {
  $algorithm, $expected = $Digest -split ':', 2
  if ($algorithm -notin @('sha256', 'sha512') -or $expected -notmatch '^[a-f0-9]+$') { throw 'Invalid runtime digest.' }
  # Use .NET directly: launching from another PowerShell edition can change PSModulePath.
  if ($algorithm -eq 'sha256') { $hasher = [Security.Cryptography.SHA256]::Create() }
  else { $hasher = [Security.Cryptography.SHA512]::Create() }
  $stream = [IO.File]::OpenRead($Path)
  try { $actual = [BitConverter]::ToString($hasher.ComputeHash($stream)).Replace('-', '') }
  finally { $stream.Dispose(); $hasher.Dispose() }
  if ($actual -ne $expected) { throw "Download checksum mismatch: $Label" }
}

function Save-VerifiedArchive($Entry, [string]$Path) {
  $uri = [uri]$Entry.url
  if ($uri.Scheme -ne 'https' -or $uri.Host -notin @('github.com', 'codeload.github.com', 'registry.npmjs.org', 'www.python.org')) {
    throw 'Unsupported runtime download origin.'
  }
  $cache = Join-Path $ArchiveDirectory ([IO.Path]::GetFileName($uri.AbsolutePath))
  if (Test-Path -LiteralPath $cache -PathType Leaf) {
    Write-Output "Checking local archive $([IO.Path]::GetFileName($cache))"
    Copy-Item -LiteralPath $cache -Destination $Path -Force
  } else {
    Write-Output "Downloading $($uri.AbsolutePath)"
    $limit = if ($Entry.size) { $Entry.size } else { 200000000 }
    $timeout = if ($limit -gt 200000000) { 4800 } else { 1200 }
    & "$env:SystemRoot\System32\curl.exe" --disable --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --connect-timeout 30 --max-time $timeout --retry 2 --max-filesize $limit --output $Path $uri.AbsoluteUri
    if ($LASTEXITCODE -ne 0) { throw "Download failed: $($uri.AbsolutePath)" }
  }
  if ($Entry.size -and (Get-Item -LiteralPath $Path).Length -ne $Entry.size) { throw "Download size mismatch: $($uri.AbsolutePath)" }
  Assert-RuntimeDigest $Path $Entry.digest $uri.AbsolutePath
}

function Install-MotionPython($Entry, [string]$Resources, [string]$Scratch) {
  $archive = Join-Path $Scratch 'python.zip'
  Save-VerifiedArchive $Entry $archive
  $runtime = New-Item -ItemType Directory -Path (Join-Path $Scratch 'python-runtime')
  & "$env:SystemRoot\System32\tar.exe" -xf $archive -C $runtime.FullName
  if ($LASTEXITCODE -ne 0) { throw 'Could not extract Python.' }
  $version = & (Join-Path $runtime.FullName 'python.exe') -I -S -B -c 'import json, math, platform; print(platform.python_version())'
  if ($LASTEXITCODE -ne 0 -or $version -ne $Entry.version) { throw 'Python runtime validation failed.' }
  Move-Item -LiteralPath $runtime.FullName -Destination (Join-Path $Resources 'python-runtime')
}

try {
  # The normal application is never run by Setup. Downloads are staged and verified before installation.
  if ([Environment]::Is64BitOperatingSystem -eq $false -or
      [Environment]::GetEnvironmentVariable('PROCESSOR_ARCHITEW6432') -eq 'ARM64' -or
      [Environment]::GetEnvironmentVariable('PROCESSOR_ARCHITECTURE') -eq 'ARM64') { throw 'Windows x64 is required.' }
  $Destination = [IO.Path]::GetFullPath($Destination)
  $lock = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'runtime-lock.json') | ConvertFrom-Json
  if ($PythonOnly) {
    $scratch = New-Item -ItemType Directory -Path (Join-Path $ArchiveDirectory ([guid]::NewGuid().ToString()))
    try { Install-MotionPython $lock.python $Destination $scratch.FullName }
    finally { Remove-Item -LiteralPath $scratch.FullName -Force -Recurse }
    exit 0
  }
  if (Test-Path -LiteralPath $Destination) { throw 'Install directory already exists. Uninstall the previous preview first.' }
  $app = New-Item -ItemType Directory -Path (Join-Path $PSScriptRoot 'app')
  $electronZip = Join-Path $PSScriptRoot 'electron.zip'
  Save-VerifiedArchive $lock.electron $electronZip
  & "$env:SystemRoot\System32\tar.exe" -xf $electronZip -C $app.FullName
  if ($LASTEXITCODE -ne 0) { throw 'Could not extract Electron.' }
  Rename-Item -LiteralPath (Join-Path $app.FullName 'electron.exe') -NewName 'HoodMagic.exe'
  Remove-Item -LiteralPath (Join-Path $app.FullName 'resources\default_app.asar')
  $resources = Join-Path $app.FullName 'resources'
  Install-MotionPython $lock.python $resources $PSScriptRoot
  Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'payload') | Copy-Item -Destination $resources -Recurse
  foreach ($package in $lock.npm) {
    if ($package.name -notmatch '^@[a-z0-9-]+/[a-z0-9-]+$') { throw 'Invalid native package identifier.' }
    $archive = Join-Path $PSScriptRoot 'native.tgz'
    Save-VerifiedArchive $package $archive
    $packagePath = Join-Path $resources ('app.asar.unpacked\node_modules\' + $package.name.Replace('/', '\'))
    New-Item -ItemType Directory -Path $packagePath -Force | Out-Null
    & "$env:SystemRoot\System32\tar.exe" -xzf $archive --strip-components 1 -C $packagePath
    if ($LASTEXITCODE -ne 0) { throw "Could not extract $($package.name)." }
    if ($package.name -eq '@esbuild/win32-x64') {
      $compiler = Join-Path $resources 'esbuild.exe'
      Move-Item -LiteralPath (Join-Path $packagePath 'esbuild.exe') -Destination $compiler
      $version = & $compiler --version
      if ($LASTEXITCODE -ne 0 -or $version -ne $package.version) { throw 'Animation compiler validation failed.' }
    }
  }
  if (-not (Test-Path -LiteralPath (Join-Path $resources 'esbuild.exe') -PathType Leaf)) { throw 'Animation compiler missing.' }
  # Use a package-owned directory. Never merge with or overwrite an existing directory.
  New-Item -ItemType Directory -Path $Destination | Out-Null
  Move-Item -LiteralPath $app.FullName -Destination (Join-Path $Destination 'app')
  exit 0
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
