# The PC-control host (lib/computer.cs) for lib/computer-mcp.js: Claude's control of mouse, keyboard and screen, the
# "may Claude take over?" question and the bar.
#   computer.ps1 -Build <file.exe>   compiles it into a program that computer-mcp.js starts on its own (one for the whole session,
#                                    it keeps the control between Claude's turns)
#   computer.ps1                     runs it right here on stdin/stdout (Claude sessions that still run the older computer-mcp.js);
#                                    nothing else may be printed on stdout then.
param([string]$Build)
$ErrorActionPreference = 'Stop'
$refs = 'System.Windows.Forms', 'System.Drawing', 'System.Web.Extensions', 'System.Core'
$cs = Join-Path $PSScriptRoot 'computer.cs'
if ($Build) {
  try {
    Add-Type -Path $cs -ReferencedAssemblies $refs -OutputAssembly $Build -OutputType WindowsApplication
  } catch {
    [Console]::Error.WriteLine('computer.cs: ' + $_.Exception.Message)
    exit 2
  }
  exit 0
}
try {
  Add-Type -Path $cs -ReferencedAssemblies $refs
} catch {
  [Console]::Error.WriteLine('computer.cs: ' + $_.Exception.Message)
  exit 2
}
[ChorusComputer.Host]::Run($null)
