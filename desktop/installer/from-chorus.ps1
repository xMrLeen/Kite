# Run by the Kite installer. Kite was called Chorus until 3.0: when Chorus is installed for this user, this takes over
# "Start with Windows", closes Chorus and removes its program files. Settings, chats and keys stay where they are; Kite uses them.
#   from-chorus.ps1 <path of Kite.exe>
param([string]$Exe)
$entry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\9c53dd40-7243-5cdd-8ef9-6952c37d09c9' # app.chorus.desktop
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$old = [string](Get-ItemProperty $entry -ErrorAction SilentlyContinue).UninstallString
if ($old -notmatch '^"([^"]+\\Uninstall Chorus\.exe)"') { exit 0 }
$uninstall = $Matches[1]
if (-not (Test-Path -LiteralPath $uninstall)) { exit 0 }
$dir = (Split-Path $uninstall) + '\'
$start = [string](Get-ItemProperty $run -ErrorAction SilentlyContinue).'app.chorus.desktop'
if ($start) {
  if ($start.StartsWith($dir, 'OrdinalIgnoreCase') -or $start.StartsWith('"' + $dir, 'OrdinalIgnoreCase')) { Set-ItemProperty $run -Name 'app.kite.desktop' -Value ($Exe + ' --hidden') }
  Remove-ItemProperty $run -Name 'app.chorus.desktop'
}
# its window first, then what it started (server, terminals): only programs from its own folder. Asked through CIM, because the setup
# starts a 32-bit PowerShell, and Get-Process does not tell that one where a 64-bit program is
$mine = { Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($dir, 'OrdinalIgnoreCase') } }
& $mine | Sort-Object { $_.Name -ne 'Chorus.exe' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
for ($i = 0; $i -lt 20 -and (& $mine); $i++) { Start-Sleep -Milliseconds 250 }
Start-Process -FilePath $uninstall -ArgumentList '/currentuser', '/S' -Wait
exit 0
