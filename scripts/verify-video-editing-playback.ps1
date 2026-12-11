param([Parameter(Mandatory=$true)][string]$Evidence)
Add-Type -AssemblyName PresentationFramework
$root=(Resolve-Path -LiteralPath $Evidence).Path
$reports=@()
foreach ($name in @('烧录.mp4','软字幕.mp4')) {
  $window = New-Object Windows.Window -Property @{ Width=324; Height=572; Left=-5000; Top=0; ShowActivated=$false; ShowInTaskbar=$false; WindowStartupLocation='Manual' }
  $player = New-Object Windows.Controls.MediaElement -Property @{ LoadedBehavior='Manual'; UnloadedBehavior='Manual'; Volume=0.0; ScrubbingEnabled=$true }
  $info = [ordered]@{ file=$name; application='Windows WPF MediaElement'; opened=$false; duration=0; width=0; height=0; position=0; failure=$null; passed=$false }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $timer = New-Object Windows.Threading.DispatcherTimer -Property @{ Interval=[TimeSpan]::FromMilliseconds(100) }
  $player.add_MediaOpened({$info.opened=$true; $info.width=$player.NaturalVideoWidth; $info.height=$player.NaturalVideoHeight; if ($player.NaturalDuration.HasTimeSpan) { $info.duration=$player.NaturalDuration.TimeSpan.TotalSeconds }})
  $player.add_MediaFailed({param($sender,$event); $info.failure=$event.ErrorException.Message; $window.Close()})
  $timer.add_Tick({$info.position=$player.Position.TotalSeconds; if ($info.position -ge 2 -or $watch.Elapsed.TotalSeconds -ge 12) { $window.Close() }})
  $window.add_ContentRendered({$player.Play()})
  $window.Content=$player
  $player.Source=[uri](Join-Path $root $name)
  $timer.Start()
  [void]$window.ShowDialog()
  $timer.Stop()
  $player.Close()
  $info.passed=$info.opened -and $info.duration -gt 11 -and $info.width -eq 320 -and $info.height -eq 568 -and $info.position -ge 2 -and !$info.failure
  $reports += [pscustomobject]$info
}
$reports | ConvertTo-Json | Tee-Object -FilePath (Join-Path $root 'independent-wpf-player.json')
if ($reports.passed -contains $false) { exit 1 }
