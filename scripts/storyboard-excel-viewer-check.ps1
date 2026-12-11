param(
  [Parameter(Mandatory=$true)][string]$WorkbookPath,
  [Parameter(Mandatory=$true)][string]$EvidenceDirectory
)
$ErrorActionPreference = 'Stop'
$workbookFile = (Resolve-Path -LiteralPath $WorkbookPath).Path
$evidence = [System.IO.Path]::GetFullPath($EvidenceDirectory)
New-Item -ItemType Directory -Force -Path $evidence | Out-Null
$excel = $null
$workbook = $null
$report = [ordered]@{ status='Blocked'; workbook=$workbookFile; viewer='Microsoft Excel COM, new isolated application, read-only workbook'; visibleNativeInteraction='Unrun'; worksheets=@(); relativeLinks=@() }
try {
  $excel = New-Object -ComObject Excel.Application
  $excel.Visible = $false
  $excel.DisplayAlerts = $false
  $excel.AutomationSecurity = 3
  $report.version = $excel.Version
  $workbook = $excel.Workbooks.Open($workbookFile, 0, $true)
  foreach ($sheet in $workbook.Worksheets) {
    $cells = @()
    foreach ($cell in $sheet.UsedRange.Cells) {
      if ($null -ne $cell.Value2) { $cells += [ordered]@{ address=$cell.Address($false,$false); value=$cell.Value2; text=$cell.Text; hasFormula=$cell.HasFormula } }
    }
    $pictureCount = 0
    foreach ($shape in $sheet.Shapes) {
      if ($shape.Type -eq 11 -or $shape.Type -eq 13) { $pictureCount++ }
    }
    $report.worksheets += [ordered]@{ name=$sheet.Name; shapeCount=$sheet.Shapes.Count; imageCount=$pictureCount; rows=$sheet.UsedRange.Rows.Count; columns=$sheet.UsedRange.Columns.Count; cells=$cells }
    foreach ($link in $sheet.Hyperlinks) {
      $address = $link.Address
      $localPath = [System.IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $workbookFile) ([System.Uri]::UnescapeDataString($address))))
      $report.relativeLinks += [ordered]@{ sheet=$sheet.Name; address=$address; relative=($address -notmatch '^(?:[a-z]+:|[/\\])'); resolved=$localPath; exists=(Test-Path -LiteralPath $localPath -PathType Leaf) }
    }
    $pdfPath = Join-Path $evidence ($sheet.Index.ToString() + '-' + $sheet.Name + '.pdf')
    $sheet.PageSetup.Orientation = 2
    $sheet.PageSetup.Zoom = $false
    $sheet.PageSetup.FitToPagesWide = 1
    $sheet.PageSetup.FitToPagesTall = $false
    $sheet.ExportAsFixedFormat(0,$pdfPath)
  }
  if (($report.relativeLinks | Where-Object { -not $_.relative -or -not $_.exists }).Count) { throw 'Excel could not resolve an exported relative audio link.' }
  $report.status = 'Passed'
} catch {
  $report.status = 'Failed'
  $report.error = $_.ToString()
  throw
} finally {
  $report | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $evidence 'excel-viewer.json') -Encoding utf8
  if ($null -ne $workbook) { $workbook.Close($false) }
  if ($null -ne $excel) { $excel.Quit(); [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel) }
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
}
