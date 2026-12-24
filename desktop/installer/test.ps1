# Installs the finished setup, starts Chorus, waits for its server and window, and removes it again.
# For a throwaway machine (GitHub Actions): it really installs and uninstalls.
param([int]$Rounds = 5)
$ErrorActionPreference = 'Stop'
$env:CHORUS_VOICE_DOWNLOAD = '0'  # the speech model is 640 MB
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
function Find-Chorus { Get-ChildItem $programs -Recurse -Depth 2 -Filter Chorus.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName }
function Install-Chorus($round) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $setup = Start-Process 'desktop\dist\Chorus-Setup.exe' '/S' -PassThru -Wait
  $ran = $clock.Elapsed.TotalSeconds
  $exe = Find-Chorus
  $first = [bool]$exe
  while (-not $exe -and $clock.Elapsed.TotalSeconds -lt $ran + 60) { Start-Sleep 1; $exe = Find-Chorus }
  Write-Host "::notice title=Install ${round}::exit code $($setup.ExitCode), setup ran $($ran.ToString('0.0')) s, app there at the first look: $first, after $($clock.Elapsed.TotalSeconds.ToString('0.0')) s"
  if ($exe) { return $exe }
  Write-Host 'Folders:'; Get-ChildItem $programs, $env:ProgramFiles -ErrorAction SilentlyContinue | Where-Object Name -Match 'chorus' | ForEach-Object { Write-Host $_.FullName; Get-ChildItem $_.FullName | ForEach-Object { Write-Host "  $($_.Name) $($_.Length)" } }
  Write-Host 'Processes:'; Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'chorus|Un_|nsis' -or $_.CommandLine -match 'Chorus-Setup' } | ForEach-Object { Write-Host "  $($_.Name) $($_.CommandLine)" }
  Write-Host 'Registry:'; Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object DisplayName -Match 'Chorus' | ForEach-Object { Write-Host "  $($_.DisplayName) $($_.UninstallString)" }
  throw "not installed, exit code $($setup.ExitCode)"
}
function Uninstall-Chorus($exe) {
  Start-Process (Join-Path (Split-Path $exe) 'Uninstall Chorus.exe') '/S' -Wait
  for ($i = 0; $i -lt 60 -and (Test-Path $exe); $i++) { Start-Sleep 1 }
  if (Test-Path $exe) { throw 'still there after uninstalling' }
  Start-Sleep 3
}
# more than once: an installer that only works most of the time has to show up here
foreach ($round in 1..($Rounds - 1)) { Uninstall-Chorus (Install-Chorus $round) }
$exe = Install-Chorus $Rounds
$dir = Split-Path $exe
foreach ($f in 'resources\tools\node.exe', 'resources\chorus\LICENSE', 'resources\chorus\NOTICE') { if (-not (Test-Path (Join-Path $dir $f))) { throw "missing: $f" } }
# without the Node.js of the build machine, as on a new PC
$env:PATH = "$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\WindowsPowerShell\v1.0"
$app = Start-Process $exe -PassThru
$state = $null; $title = ''
for ($i = 0; $i -lt 90; $i++) {
  Start-Sleep 1
  try { $state = Invoke-RestMethod 'http://127.0.0.1:7777/api/state' -TimeoutSec 3 } catch {}
  $title = @(Get-Process Chorus -ErrorAction SilentlyContinue | Where-Object MainWindowTitle | Select-Object -ExpandProperty MainWindowTitle)[0]
  if ($state -and $title) { break }
}
if (-not $state) { throw 'the server did not answer' }
if (-not $title) { throw 'no window' }
$node = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*server.js*' } | Select-Object -First 1
if ($node.ExecutablePath -notlike "$dir*") { throw "the server runs with another Node.js: $($node.ExecutablePath)" }
Get-Process Chorus -ErrorAction SilentlyContinue | Stop-Process -Force
Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like "$dir*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 3
Uninstall-Chorus $exe
Write-Output "OK: installs, server answers, opens '$title', uninstalls"
