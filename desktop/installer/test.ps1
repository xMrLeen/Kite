# Installs the finished setup, starts Kite, waits for its server and window, and removes it again.
# For a throwaway machine (GitHub Actions): it really installs and uninstalls.
param([int]$Rounds = 5)
$ErrorActionPreference = 'Stop'
$env:KITE_VOICE_DOWNLOAD = '0'  # the speech model is 640 MB
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
function Find-Kite { Get-ChildItem $programs -Recurse -Depth 2 -Filter Kite.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName }
function Install-Kite($round) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $setup = Start-Process 'desktop\dist\Kite-Setup.exe' '/S' -PassThru -Wait
  $ran = $clock.Elapsed.TotalSeconds
  $exe = Find-Kite
  $first = [bool]$exe
  while (-not $exe -and $clock.Elapsed.TotalSeconds -lt $ran + 60) { Start-Sleep 1; $exe = Find-Kite }
  Write-Host "::notice title=Install ${round}::exit code $($setup.ExitCode), setup ran $($ran.ToString('0.0')) s, app there at the first look: $first, after $($clock.Elapsed.TotalSeconds.ToString('0.0')) s"
  if ($exe) { return $exe }
  Write-Host 'Folders:'; Get-ChildItem $programs, $env:ProgramFiles -ErrorAction SilentlyContinue | Where-Object Name -Match 'kite' | ForEach-Object { Write-Host $_.FullName; Get-ChildItem $_.FullName | ForEach-Object { Write-Host "  $($_.Name) $($_.Length)" } }
  Write-Host 'Processes:'; Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'kite|Un_|nsis' -or $_.CommandLine -match 'Kite-Setup' } | ForEach-Object { Write-Host "  $($_.Name) $($_.CommandLine)" }
  Write-Host 'Registry:'; Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object DisplayName -Match 'Kite' | ForEach-Object { Write-Host "  $($_.DisplayName) $($_.UninstallString)" }
  throw "not installed, exit code $($setup.ExitCode)"
}
function Uninstall-Kite($exe) {
  Start-Process (Join-Path (Split-Path $exe) 'Uninstall Kite.exe') '/S' -Wait
  for ($i = 0; $i -lt 60 -and (Test-Path $exe); $i++) { Start-Sleep 1 }
  if (Test-Path $exe) { throw 'still there after uninstalling' }
  Start-Sleep 3
}
# Kite was called Chorus until 3.0. A stand-in for an installed Chorus: a program that runs from its folder, an uninstaller, the entries in
# the registry and the window's settings. The setup has to close and remove it, and Kite has to start with Windows and keep the settings.
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\9c53dd40-7243-5cdd-8ef9-6952c37d09c9'
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$oldDir = Join-Path $programs 'Chorus'; $oldData = Join-Path $env:APPDATA 'Chorus'; $newData = Join-Path $env:APPDATA 'Kite'
function Add-OldChorus {
  New-Item -ItemType Directory -Force $oldDir, $oldData | Out-Null
  Add-Type -OutputType ConsoleApplication -OutputAssembly (Join-Path $oldDir 'Chorus.exe') -TypeDefinition 'class Old { static void Main() { System.Threading.Thread.Sleep(600000); } }'
  Add-Type -OutputType ConsoleApplication -OutputAssembly (Join-Path $oldDir 'Uninstall Chorus.exe') -TypeDefinition @'
class Un { static void Main(string[] a) {
  string d = System.IO.Path.GetDirectoryName(System.Reflection.Assembly.GetExecutingAssembly().Location);
  if (System.Array.IndexOf(a, "/S") < 0) System.Environment.Exit(3);
  System.IO.File.Delete(System.IO.Path.Combine(d, "Chorus.exe"));
  Microsoft.Win32.Registry.CurrentUser.DeleteSubKeyTree(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\9c53dd40-7243-5cdd-8ef9-6952c37d09c9");
} }
'@
  New-Item -Force $uninstallKey | Out-Null
  Set-ItemProperty $uninstallKey -Name DisplayName -Value 'Chorus 2.3.0'
  Set-ItemProperty $uninstallKey -Name UninstallString -Value ('"' + (Join-Path $oldDir 'Uninstall Chorus.exe') + '" /currentuser')
  Set-ItemProperty $runKey -Name 'app.chorus.desktop' -Value ((Join-Path $oldDir 'Chorus.exe') + ' --hidden')
  Set-Content (Join-Path $oldData 'Local State') '{}'
  Set-Content (Join-Path $oldData 'desktop-prefs.json') '{"fullscreen":false,"sleep":true}'
  Start-Process (Join-Path $oldDir 'Chorus.exe') -WindowStyle Hidden
}
function Test-OldChorusGone($exe) {
  if (Get-Process Chorus -ErrorAction SilentlyContinue) { throw 'the old Chorus still runs' }
  if (Test-Path (Join-Path $oldDir 'Chorus.exe')) { throw 'the old Chorus is still there' }
  if (Test-Path $uninstallKey) { throw 'the old Chorus is still listed as installed' }
  $run = Get-ItemProperty $runKey
  if ($run.'app.chorus.desktop') { throw 'the old Chorus still starts with Windows' }
  if ($run.'app.kite.desktop' -ne "$exe --hidden") { throw "Kite does not start with Windows: $($run.'app.kite.desktop')" }
  Remove-ItemProperty $runKey -Name 'app.kite.desktop'
}
# more than once: an installer that only works most of the time has to show up here
foreach ($round in 1..($Rounds - 1)) { Uninstall-Kite (Install-Kite $round) }
Remove-Item $newData -Recurse -Force -ErrorAction SilentlyContinue
Add-OldChorus
$exe = Install-Kite $Rounds
Test-OldChorusGone $exe
Write-Host '::notice title=Chorus::the installed Chorus was closed and removed'
$dir = Split-Path $exe
foreach ($f in 'resources\tools\node.exe', 'resources\kite\LICENSE', 'resources\kite\NOTICE', 'resources\kite\node_modules\ws\package.json', 'resources\tools\node_modules\npm\package.json') { if (-not (Test-Path (Join-Path $dir $f))) { throw "missing: $f" } }
# without the Node.js of the build machine, as on a new PC
$env:PATH = "$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\WindowsPowerShell\v1.0"
$app = Start-Process $exe -PassThru
$state = $null; $title = ''
for ($i = 0; $i -lt 90; $i++) {
  Start-Sleep 1
  try { $state = Invoke-RestMethod 'http://127.0.0.1:7777/api/state' -TimeoutSec 3 } catch {}
  $title = @(Get-Process Kite -ErrorAction SilentlyContinue | Where-Object MainWindowTitle | Select-Object -ExpandProperty MainWindowTitle)[0]
  if ($state -and $title) { break }
}
if (-not $state) { throw 'the server did not answer' }
if (-not $title) { throw 'no window' }
if (Test-Path $oldData) { throw 'the settings of the old Chorus window were not moved' }
if ((Get-Content (Join-Path $newData 'desktop-prefs.json') -Raw) -notmatch '"sleep":true') { throw 'the settings of the old Chorus window are lost' }
$node = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*server.js*' } | Select-Object -First 1
if ($node.ExecutablePath -notlike "$dir*") { throw "the server runs with another Node.js: $($node.ExecutablePath)" }
Get-Process Kite -ErrorAction SilentlyContinue | Stop-Process -Force
Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like "$dir*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 3
Uninstall-Kite $exe
Write-Output "OK: installs, replaces Chorus, server answers, opens '$title', uninstalls"
