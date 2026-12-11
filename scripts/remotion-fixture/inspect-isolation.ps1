# No system changes: inspect this Windows host, do not enable features or alter networking.
$os = Get-CimInstance Win32_OperatingSystem
$edition = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').EditionID
$feature = Get-CimInstance Win32_OptionalFeature -Filter "Name='Containers-DisposableClientVM'"
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
[pscustomobject]@{
    os = $os.Caption
    version = $os.Version
    editionId = $edition
    sandboxOptionalFeature = if ($feature) { $feature.InstallState } else { 'not reported' }
    sandboxExecutablePresent = (Test-Path -LiteralPath "$env:SystemRoot\System32\WindowsSandbox.exe")
    hypervisorPresent = (Get-CimInstance Win32_ComputerSystem).HypervisorPresent
    elevatedAdministrator = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    enforcementTested = $false
} | ConvertTo-Json
