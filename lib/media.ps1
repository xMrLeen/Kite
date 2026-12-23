# The helper behind lib/media.js: whatever plays on this computer, through Windows' own media controls (the panel the media keys use):
# Spotify, a YouTube tab in Chrome/Edge/Firefox, VLC, any player that shows up there.
# Which one: the one you chose (source <id>), else the one shown last while it still plays, else the one that plays, else the last one.
# So a paused Spotify gives way to a video you start, and comes back when that tab is closed. Chorus' own sounds never count.
# Prints one JSON line whenever what plays changes ({t:'state'}), the cover once per song ({t:'art'}); reads one command per line on stdin.
# Ends when stdin closes or the Chorus server ($parent) is gone.
param([int]$parent = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function Say($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4)); [Console]::Out.Flush() }
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
  function Await($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); if (-not $t.Wait(5000)) { throw 'timeout' }; $t.Result }
  $MT = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
  $PT = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
  $mgr = Await ($MT::RequestAsync()) $MT
} catch { Say @{ t = 'error'; msg = 'Windows media controls are not available: ' + $_.Exception.Message }; exit 1 }

$in = New-Object IO.StreamReader([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$pending = $in.ReadLineAsync()
$last = ''; $artKey = ''; $wantPlay = [DateTime]::MinValue; $running = $false; $runAt = [DateTime]::MinValue; $parentAt = [DateTime]::Now

$pin = ''; $cur = '' # the source you chose; the source shown last
function Sessions { @($mgr.GetSessions() | Where-Object { $_.SourceAppUserModelId -notmatch 'chorus' }) }
function Playing($s) { try { [string]$s.GetPlaybackInfo().PlaybackStatus -eq 'Playing' } catch { $false } }
function AppName($id) {
  $i = [string]$id
  if ($i -match 'spotify') { return 'Spotify' }
  if ($i -match 'chrome') { return 'Chrome' }
  if ($i -match 'msedge|MicrosoftEdge') { return 'Edge' }
  if ($i -match 'firefox|308046B0AF4A39CB') { return 'Firefox' }
  if ($i -match 'brave') { return 'Brave' }
  if ($i -match 'opera') { return 'Opera' }
  if ($i -match 'vivaldi') { return 'Vivaldi' }
  if ($i -match 'vlc') { return 'VLC' }
  if ($i -match 'ZuneMusic|Media\.Player|wmplayer') { return 'Media Player' }
  if ($i -match 'AppleMusic|iTunes') { return 'Apple Music' }
  if ($i -match 'discord') { return 'Discord' }
  $n = (($i -split '[!\\/]')[-1] -replace '\.exe$', '' -replace '_[a-z0-9]{8,}$', '')
  if ($n -match '\.') { $n = ($n -split '\.')[-1] }
  if (-not $n) { return 'Player' }
  if ($n.Length -gt 24) { $n = $n.Substring(0, 24) }
  $n.Substring(0, 1).ToUpper() + $n.Substring(1)
}
function Pick {
  $all = Sessions
  if (-not $all.Count) { return $null }
  if ($pin) { $p = $all | Where-Object { $_.SourceAppUserModelId -eq $pin } | Select-Object -First 1; if ($p) { return $p }; $script:pin = '' }
  $shown = $all | Where-Object { $_.SourceAppUserModelId -eq $cur } | Select-Object -First 1
  if ($shown -and (Playing $shown)) { return $shown }
  $play = @($all | Where-Object { Playing $_ })
  $now = $null; try { $now = $mgr.GetCurrentSession() } catch {}
  if ($play.Count) {
    $hit = $null; if ($now) { $hit = $play | Where-Object { $_.SourceAppUserModelId -eq $now.SourceAppUserModelId } | Select-Object -First 1 }
    if (-not $hit) { $hit = $play[0] }
    $script:cur = $hit.SourceAppUserModelId; return $hit
  }
  if ($shown) { return $shown }
  $hit = $null; if ($now) { $hit = $all | Where-Object { $_.SourceAppUserModelId -eq $now.SourceAppUserModelId } | Select-Object -First 1 }
  if (-not $hit) { $hit = $all[0] }
  $script:cur = $hit.SourceAppUserModelId; $hit
}
# The player's own volume (the one in Windows' volume mixer, lib/appvol.cs): its processes' audio sessions. A browser's volume is
# the whole browser's, every tab. $null when the player has no sound session (yet).
$volOk = $null; $volNow = $null; $volAt = [DateTime]::MinValue; $volKey = ''
function ProcNames($id) {
  $i = [string]$id
  switch -regex ($i) {
    'spotify' { return @('spotify') }
    'msedge|MicrosoftEdge' { return @('msedge') }
    'chrome' { return @('chrome') }
    'firefox|308046B0AF4A39CB' { return @('firefox') }
    'brave' { return @('brave') }
    'opera' { return @('opera') }
    'vivaldi' { return @('vivaldi') }
    'vlc' { return @('vlc') }
    'ZuneMusic|Media\.Player|wmplayer' { return @('Microsoft.Media.Player', 'wmplayer', 'Music.UI') }
    'AppleMusic|iTunes' { return @('AppleMusic', 'iTunes') }
    'discord' { return @('discord') }
  }
  @((($i -split '[!\\/]')[-1] -replace '\.exe$', ''))
}
function AppVol($s, [float]$level = -1, [int]$mute = -1) {
  if ($null -eq $script:volOk) { try { Add-Type -Path (Join-Path $PSScriptRoot 'appvol.cs'); $script:volOk = $true } catch { $script:volOk = $false; Say @{ t = 'error'; msg = 'Volume: ' + $_.Exception.Message } } }
  if (-not $script:volOk -or -not $s) { return $null }
  $r = [ChorusAudio.AppVolume]::Apply([string[]](ProcNames $s.SourceAppUserModelId), $level, $mute)
  if ($r[2] -lt 1) { return $null }
  @{ v = [int][Math]::Round($r[0] * 100); m = ($r[1] -gt 0) }
}
function Open($uri) { Start-Process $uri }
function Run($line) {
  $c, $arg = $line -split ' ', 2
  $s = Pick
  switch ($c) {
    'toggle' { if ($s) { $null = Await ($s.TryTogglePlayPauseAsync()) ([bool]) } else { Open 'spotify:'; $script:wantPlay = [DateTime]::Now.AddSeconds(20) } }
    'play'   { if ($s) { $null = Await ($s.TryPlayAsync()) ([bool]) } else { Open 'spotify:'; $script:wantPlay = [DateTime]::Now.AddSeconds(20) } }
    'pause'  { if ($s) { $null = Await ($s.TryPauseAsync()) ([bool]) } }
    'next'   { if ($s) { $null = Await ($s.TrySkipNextAsync()) ([bool]) } }
    'prev'   { if ($s) { $null = Await ($s.TrySkipPreviousAsync()) ([bool]) } }
    'seek'   { if ($s -and $arg -match '^\d+$') { $null = Await ($s.TryChangePlaybackPositionAsync([long]$arg * 10000)) ([bool]) } }
    'open'   { if (-not $s -or $s.SourceAppUserModelId -match 'spotify') { Open 'spotify:' } }
    'search' { if ($arg) { Open ('spotify:search:' + $arg) } }
    'source' { $script:pin = [string]$arg; if ($arg) { $script:cur = [string]$arg } } # '' = choose by itself again
    'volume' { if ($s -and $arg -match '^\d{1,3}$') { $script:volNow = AppVol $s ([Math]::Min(100, [int]$arg) / 100); $script:volAt = [DateTime]::Now; $script:volKey = $s.SourceAppUserModelId } }
    'vmute'  { if ($s -and $arg -match '^[01]$') { $script:volNow = AppVol $s -1 ([int]$arg); $script:volAt = [DateTime]::Now; $script:volKey = $s.SourceAppUserModelId } }
  }
  $script:last = '' # tell what it is now, right away
}

while ($true) {
  try {
    while ($pending.IsCompleted) {
      $line = $pending.Result
      if ($null -eq $line) { exit 0 }
      try { Run $line.Trim() } catch { Say @{ t = 'error'; msg = $_.Exception.Message } }
      $pending = $in.ReadLineAsync()
    }
    if ($parent -and ([DateTime]::Now - $parentAt).TotalSeconds -gt 5) { $parentAt = [DateTime]::Now; if (-not (Get-Process -Id $parent -ErrorAction SilentlyContinue)) { exit 0 } }
    $s = Pick
    if (-not $s) {
      if (([DateTime]::Now - $runAt).TotalSeconds -gt 3) { $runAt = [DateTime]::Now; $running = [bool](Get-Process Spotify -ErrorAction SilentlyContinue) }
      $st = @{ t = 'state'; on = $false; running = $running; starting = ($wantPlay -gt [DateTime]::Now) }
    } else {
      $pi = $s.GetPlaybackInfo(); $tl = $s.GetTimelineProperties(); $mp = Await ($s.TryGetMediaPropertiesAsync()) $PT
      $playing = [string]$pi.PlaybackStatus -eq 'Playing'
      if ($wantPlay -gt [DateTime]::Now -and -not $playing -and $mp.Title) { $wantPlay = [DateTime]::MinValue; $null = Await ($s.TryPlayAsync()) ([bool]) }
      $key = $mp.Title + '|' + $mp.Artist + '|' + $mp.AlbumTitle
      if ($key -ne $artKey -and $mp.Thumbnail) {
        try {
          # the stream comes as a bare COM object that PowerShell cannot cast; reflection can (it asks COM for the interface)
          $rs = Await ($mp.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
          $size = [uint32][Windows.Storage.Streams.IRandomAccessStream].GetProperty('Size').GetValue($rs)
          $type = [Windows.Storage.Streams.IContentTypeProvider].GetProperty('ContentType').GetValue($rs)
          $dr = [Windows.Storage.Streams.DataReader].GetConstructor(@([Windows.Storage.Streams.IInputStream])).Invoke(@($rs))
          $n = Await ($dr.LoadAsync($size)) ([uint32]); $b = New-Object byte[] $n; $dr.ReadBytes($b); $dr.Dispose()
          if ($n -gt 0) { Say @{ t = 'art'; key = $key; type = $type; b64 = [Convert]::ToBase64String($b) }; $artKey = $key }
        } catch {}
      }
      $c = $pi.Controls
      if ($volKey -ne $s.SourceAppUserModelId -or ([DateTime]::Now - $volAt).TotalMilliseconds -gt 1000) { $volKey = $s.SourceAppUserModelId; $volAt = [DateTime]::Now; try { $volNow = AppVol $s } catch { $volNow = $null } }
      $src = @(Sessions | ForEach-Object { @{ id = [string]$_.SourceAppUserModelId; app = (AppName $_.SourceAppUserModelId); playing = (Playing $_) } })
      $st = @{ t = 'state'; on = $true; running = $true; playing = $playing; status = [string]$pi.PlaybackStatus
        app = (AppName $s.SourceAppUserModelId); appId = [string]$s.SourceAppUserModelId; pinned = [bool]$pin; sources = $src
        title = $mp.Title; artist = $mp.Artist; album = $mp.AlbumTitle; art = $(if ($artKey -eq $key) { $key } else { '' })
        pos = [long]$tl.Position.TotalMilliseconds; dur = [long]$tl.EndTime.TotalMilliseconds; at = $tl.LastUpdatedTime.ToUnixTimeMilliseconds()
        canNext = $c.IsNextEnabled; canPrev = $c.IsPreviousEnabled; canSeek = $c.IsPlaybackPositionEnabled
        vol = $(if ($volNow) { $volNow.v } else { $null }); muted = [bool]($volNow -and $volNow.m) }
    }
    $j = $st | ConvertTo-Json -Compress -Depth 4
    if ($j -ne $last) { $last = $j; [Console]::Out.WriteLine($j); [Console]::Out.Flush() }
  } catch { }
  Start-Sleep -Milliseconds 350
}
