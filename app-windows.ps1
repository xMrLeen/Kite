# Opens Chorus as a local app window. Starts the server hidden if it is not running yet.
$ErrorActionPreference = 'SilentlyContinue'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$url = 'http://localhost:7777'
function Test-BF { try { (Invoke-WebRequest "$url/api/state" -UseBasicParsing -TimeoutSec 1).StatusCode -eq 200 } catch { $false } }
if (-not (Test-BF)) {
  if (-not (Test-Path "$dir\\node_modules\\sherpa-onnx-node")) { Start-Process -Wait -WindowStyle Hidden -WorkingDirectory $dir npm.cmd 'install' }
  Start-Process -WindowStyle Hidden -WorkingDirectory $dir node 'server.js'
  for ($i = 0; $i -lt 40 -and -not (Test-BF); $i++) { Start-Sleep -Milliseconds 250 }
}
$edge = @("${env:ProgramFiles(x86)}\\Microsoft\\Edge\\Application\\msedge.exe", "$env:ProgramFiles\\Microsoft\\Edge\\Application\\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$chrome = @("$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe", "$env:LOCALAPPDATA\\Google\\Chrome\\Application\\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$browser = if ($edge) { $edge } else { $chrome }
if ($browser) { Start-Process $browser "--app=$url --window-size=1440,900" } else { Start-Process $url }
