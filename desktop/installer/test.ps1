# Installs the finished setup, starts Chorus, waits for its server and window, and removes it again.
# For a throwaway machine (GitHub Actions): it really installs and uninstalls.
$ErrorActionPreference = 'Stop'
$env:CHORUS_VOICE_DOWNLOAD = '0'  # the speech model is 640 MB
Start-Process 'desktop\dist\Chorus-Setup.exe' '/S' -Wait
$exe = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Programs') -Recurse -Depth 2 -Filter Chorus.exe | Select-Object -First 1 -ExpandProperty FullName
if (-not $exe) { throw 'not installed' }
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
Start-Process (Join-Path $dir 'Uninstall Chorus.exe') '/S' -Wait
for ($i = 0; $i -lt 60 -and (Test-Path $exe); $i++) { Start-Sleep 1 }
if (Test-Path $exe) { throw 'still there after uninstalling' }
Write-Output "OK: installs, server answers, opens '$title', uninstalls"
