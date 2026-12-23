# Run by the Chorus installer: puts the bundled tools folder (Node.js, claude, codex, gemini, opencode)
# on the user's PATH, or takes it off again when Chorus is uninstalled.
#   chorus-path.ps1 add|remove <folder>
param([string]$Action, [string]$Dir)
if (-not $Dir) { exit 1 }
$dir = $Dir.Trim('"').TrimEnd('\')
$key = Get-Item 'HKCU:\Environment'
# read the raw value, so entries like %USERPROFILE%\... stay as they are, and keep its type
$old = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$kind = if ($key.GetValueNames() -contains 'Path') { $key.GetValueKind('Path') } else { 'ExpandString' }
$list = @(if ($old) { $old -split ';' | Where-Object { $_.TrimEnd('\') -ne $dir } })
if ($Action -eq 'add') { if ($list.Count -and $list[-1] -eq '') { $list[-1] = $dir } else { $list += $dir } }
$new = $list -join ';'
if ($new -ne $old) { Set-ItemProperty 'HKCU:\Environment' -Name Path -Value $new -Type $kind }
# setting a variable this way also tells open programs (Explorer, new terminals) that PATH changed
if ($Action -eq 'add') { [Environment]::SetEnvironmentVariable('CHORUS_TOOLS', $dir, 'User') }
else { [Environment]::SetEnvironmentVariable('CHORUS_TOOLS', $null, 'User') }
