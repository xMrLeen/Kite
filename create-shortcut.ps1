# Creates "Chorus" shortcuts on the Desktop and in the Start menu (opens as an app window).
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$sh = New-Object -ComObject WScript.Shell
foreach ($target in @([Environment]::GetFolderPath('Desktop'), "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs")) {
  $lnk = $sh.CreateShortcut("$target\\Chorus.lnk")
  $lnk.TargetPath = 'powershell.exe'
  $lnk.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$dir\\app-windows.ps1`""
  $lnk.WorkingDirectory = $dir
  $lnk.IconLocation = "$dir\\public\\icon.ico"
  $lnk.WindowStyle = 7
  $lnk.Save()
}
Write-Host 'Shortcuts created: Desktop and Start menu -> Chorus' -ForegroundColor Green
