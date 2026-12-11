param(
  [Parameter(Mandatory = $true)][string]$Destination,
  [Parameter(Mandatory = $true)][string]$ArchiveDirectory
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Save-VerifiedArchive($Entry, [string]$Path) {
  $uri = [uri]$Entry.url
  if ($uri.Scheme -ne 'https' -or $uri.Host -notin @('github.com', 'registry.npmjs.org')) {
    throw 'Unsupported runtime download origin.'
  }
  $algorithm, $expected = $Entry.digest -split ':', 2
  if ($algorithm -notin @('sha256', 'sha512') -or $expected -notmatch '^[a-f0-9]+$') { throw 'Invalid runtime digest.' }
  $cache = Join-Path $ArchiveDirectory ([IO.Path]::GetFileName($uri.AbsolutePath))
  if (Test-Path -LiteralPath $cache -PathType Leaf) {
    Write-Output "Checking local archive $([IO.Path]::GetFileName($cache))"
    Copy-Item -LiteralPath $cache -Destination $Path -Force
  } else {
    Write-Output "Downloading $($uri.AbsolutePath)"
    & "$env:SystemRoot\System32\curl.exe" --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --connect-timeout 30 --max-time 1200 --retry 2 --max-filesize 200000000 --output $Path $uri.AbsoluteUri
    if ($LASTEXITCODE -ne 0) { throw "Download failed: $($uri.AbsolutePath)" }
  }
  # Use .NET directly: launching from another PowerShell edition can change PSModulePath.
  if ($algorithm -eq 'sha256') { $hasher = [Security.Cryptography.SHA256]::Create() }
  else { $hasher = [Security.Cryptography.SHA512]::Create() }
  $stream = [IO.File]::OpenRead($Path)
  try { $actual = [BitConverter]::ToString($hasher.ComputeHash($stream)).Replace('-', '') }
  finally { $stream.Dispose(); $hasher.Dispose() }
  if ($actual -ne $expected) { throw "Download checksum mismatch: $($uri.AbsolutePath)" }
}

try {
  # The normal application is never run by Setup. Downloads are staged and verified before installation.
  if ([Environment]::Is64BitOperatingSystem -eq $false -or
      [Environment]::GetEnvironmentVariable('PROCESSOR_ARCHITEW6432') -eq 'ARM64' -or
      [Environment]::GetEnvironmentVariable('PROCESSOR_ARCHITECTURE') -eq 'ARM64') { throw 'Windows x64 is required.' }
  $Destination = [IO.Path]::GetFullPath($Destination)
  if (Test-Path -LiteralPath $Destination) { throw 'Install directory already exists. Uninstall the previous preview first.' }
  $lock = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'runtime-lock.json') | ConvertFrom-Json
  $app = New-Item -ItemType Directory -Path (Join-Path $PSScriptRoot 'app')
  $electronZip = Join-Path $PSScriptRoot 'electron.zip'
  Save-VerifiedArchive $lock.electron $electronZip
  & "$env:SystemRoot\System32\tar.exe" -xf $electronZip -C $app.FullName
  if ($LASTEXITCODE -ne 0) { throw 'Could not extract Electron.' }
  Rename-Item -LiteralPath (Join-Path $app.FullName 'electron.exe') -NewName 'HoodMagic.exe'
  Remove-Item -LiteralPath (Join-Path $app.FullName 'resources\default_app.asar')
  $resources = Join-Path $app.FullName 'resources'
  Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'payload') | Copy-Item -Destination $resources -Recurse
  $openCodeZip = Join-Path $resources 'creative-runtime\opencode-windows-x64.zip'
  Save-VerifiedArchive $lock.opencode $openCodeZip
  foreach ($package in $lock.npm) {
    if ($package.name -notmatch '^@[a-z0-9-]+/[a-z0-9-]+$') { throw 'Invalid native package identifier.' }
    $archive = Join-Path $PSScriptRoot 'native.tgz'
    Save-VerifiedArchive $package $archive
    $packagePath = Join-Path $resources ('app.asar.unpacked\node_modules\' + $package.name.Replace('/', '\'))
    New-Item -ItemType Directory -Path $packagePath -Force | Out-Null
    & "$env:SystemRoot\System32\tar.exe" -xzf $archive --strip-components 1 -C $packagePath
    if ($LASTEXITCODE -ne 0) { throw "Could not extract $($package.name)." }
  }
  # Use a package-owned directory. Never merge with or overwrite an existing directory.
  New-Item -ItemType Directory -Path $Destination | Out-Null
  Move-Item -LiteralPath $app.FullName -Destination (Join-Path $Destination 'app')
  exit 0
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
