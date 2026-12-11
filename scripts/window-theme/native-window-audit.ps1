param(
  [Parameter(Mandatory = $true)][Int64]$WindowHandle,
  [Parameter(Mandatory = $true)][int]$ExpectedProcessId,
  [ValidateSet('capture', 'move', 'click', 'double-click', 'drag')][string]$Action = 'capture',
  [string]$OutputFile,
  [int]$OffsetX = 0,
  [int]$OffsetY = 0,
  [int]$DeltaX = 0,
  [int]$DeltaY = 0
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class HoodMagicNativeThemeAudit {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT rect);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint from, uint to, bool attach);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr wp, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
[HoodMagicNativeThemeAudit]::SetProcessDPIAware() | Out-Null
$handle = [IntPtr]$WindowHandle
$ownerProcessId = [uint32]0
[HoodMagicNativeThemeAudit]::GetWindowThreadProcessId($handle, [ref]$ownerProcessId) | Out-Null
if ($ownerProcessId -ne $ExpectedProcessId) { throw 'Refusing to operate a window outside this audit process.' }
$rect = New-Object HoodMagicNativeThemeAudit+RECT
if (-not [HoodMagicNativeThemeAudit]::GetWindowRect($handle, [ref]$rect)) { throw 'Audit window is unavailable.' }
[HoodMagicNativeThemeAudit]::SetForegroundWindow($handle) | Out-Null
if ([HoodMagicNativeThemeAudit]::GetForegroundWindow() -ne $handle) {
  # This helper is a separate short-lived process, not the last input owner.
  # Temporarily share its input queue to activate only the verified audit HWND.
  $foregroundProcessId = [uint32]0
  $foregroundThread = [HoodMagicNativeThemeAudit]::GetWindowThreadProcessId(
    [HoodMagicNativeThemeAudit]::GetForegroundWindow(), [ref]$foregroundProcessId)
  $currentThread = [HoodMagicNativeThemeAudit]::GetCurrentThreadId()
  $attached = $foregroundThread -ne 0 -and $foregroundThread -ne $currentThread -and
    [HoodMagicNativeThemeAudit]::AttachThreadInput($currentThread, $foregroundThread, $true)
  try {
    [HoodMagicNativeThemeAudit]::BringWindowToTop($handle) | Out-Null
    [HoodMagicNativeThemeAudit]::SetForegroundWindow($handle) | Out-Null
  } finally {
    if ($attached) { [HoodMagicNativeThemeAudit]::AttachThreadInput($currentThread, $foregroundThread, $false) | Out-Null }
  }
}
Start-Sleep -Milliseconds 180
if ([HoodMagicNativeThemeAudit]::GetForegroundWindow() -ne $handle) {
  throw 'Audit window could not acquire foreground; refusing desktop input or an obstructed capture.'
}
if ($Action -eq 'capture') {
  $outputRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../output')) + [System.IO.Path]::DirectorySeparatorChar
  $resolvedOutput = [System.IO.Path]::GetFullPath($OutputFile)
  if (-not $resolvedOutput.StartsWith($outputRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Screenshots must stay under repository output.' }
  $screenRect = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $captureRect = [System.Drawing.Rectangle]::Intersect($screenRect, [System.Drawing.Rectangle]::FromLTRB($rect.Left, $rect.Top, $rect.Right, $rect.Bottom))
  if ($captureRect.Width -le 0 -or $captureRect.Height -le 0) { throw 'Audit window is outside the visible desktop.' }
  $bitmap = New-Object System.Drawing.Bitmap($captureRect.Width, $captureRect.Height)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.CopyFromScreen($captureRect.X, $captureRect.Y, 0, 0, $captureRect.Size)
    $bitmap.Save($resolvedOutput, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally { $graphics.Dispose(); $bitmap.Dispose() }
  @{ file = $resolvedOutput; width = $captureRect.Width; height = $captureRect.Height; x = $captureRect.X; y = $captureRect.Y } | ConvertTo-Json -Compress
} else {
  if ($OffsetX -lt 0 -or $OffsetY -lt 0 -or $OffsetX -ge ($rect.Right - $rect.Left) -or $OffsetY -ge ($rect.Bottom - $rect.Top)) {
    throw 'Audit input must stay inside the verified window.'
  }
  $x = $rect.Left + $OffsetX
  $y = $rect.Top + $OffsetY
  if (-not [HoodMagicNativeThemeAudit]::SetCursorPos($x, $y)) { throw 'Audit cursor positioning is unavailable.' }
  Start-Sleep -Milliseconds 100
  $cursor = New-Object HoodMagicNativeThemeAudit+POINT
  if (-not [HoodMagicNativeThemeAudit]::GetCursorPos([ref]$cursor) -or $cursor.X -ne $x -or $cursor.Y -ne $y) {
    throw 'Audit cursor position changed; refusing to send input to another desktop target.'
  }
  if ([HoodMagicNativeThemeAudit]::GetForegroundWindow() -ne $handle) {
    throw 'Audit foreground changed; refusing to send input to another window.'
  }
  $hitTest = [HoodMagicNativeThemeAudit]::SendMessage($handle, 0x84, [IntPtr]::Zero, [IntPtr]($x -bor ($y -shl 16))).ToInt64()
  if ($Action -eq 'move') {
    @{ action = $Action; x = $x; y = $y; hitTest = $hitTest; foreground = [HoodMagicNativeThemeAudit]::GetForegroundWindow().ToInt64() } | ConvertTo-Json -Compress
    return
  }
  [HoodMagicNativeThemeAudit]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 100
  if ($Action -eq 'drag') {
    for ($step = 1; $step -le 8; $step++) {
      [HoodMagicNativeThemeAudit]::SetCursorPos(($x + $DeltaX * $step / 8), ($y + $DeltaY * $step / 8)) | Out-Null
      Start-Sleep -Milliseconds 50
    }
  }
  [HoodMagicNativeThemeAudit]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
  if ($Action -eq 'double-click') {
    Start-Sleep -Milliseconds 80
    [HoodMagicNativeThemeAudit]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
    [HoodMagicNativeThemeAudit]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
  }
  $after = New-Object HoodMagicNativeThemeAudit+RECT
  [HoodMagicNativeThemeAudit]::GetWindowRect($handle, [ref]$after) | Out-Null
  @{ action = $Action; x = $x; y = $y; hitTest = $hitTest; foreground = [HoodMagicNativeThemeAudit]::GetForegroundWindow().ToInt64(); before = @{x=$rect.Left;y=$rect.Top}; after = @{x=$after.Left;y=$after.Top} } | ConvertTo-Json -Compress -Depth 4
}
