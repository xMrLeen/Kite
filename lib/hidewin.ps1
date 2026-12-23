# The agents' Chrome window (lib/agentbrowser.js), kept out of sight: off screen, out of the taskbar and Alt+Tab, but still a normal,
# drawing window (Chorus shows its pages live). Usage: powershell -NoProfile -ExecutionPolicy Bypass -File hidewin.ps1 <mode> [pid]
#   hide <pid>  hide the windows of that Chrome browser process
#   show <pid>  bring them back on screen, in front (to sign in by hand)
#   guard       remember the window in front, print "ready", read Chrome's pid from stdin, hide its first window as soon as it
#               appears and give the focus back (a starting Chrome takes it, and keys would then go to a window you cannot see)
#   keeper <pid> runs until Chrome ends: Chrome takes the focus whenever a tab opens or comes to the front, so it is handed back
#               to the window that had it, and a window Chrome opens later (a popup) goes out of sight too
param([string]$mode, [int]$procId)
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Collections.Generic; using System.Text;
public static class ChorusWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr h, int i, int v);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  public static bool OnScreen(IntPtr h) { RECT r; return GetWindowRect(h, out r) && r.L > -30000; }
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int size);
  // the window you would see first: the top one that is visible, on screen, titled and not Chrome's
  public static IntPtr Next(uint pid) {
    IntPtr hit = IntPtr.Zero;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); int cloaked;
      if (p != pid && IsWindowVisible(h) && GetWindowTextLength(h) > 0 && (GetWindowLong(h, -20) & 0x80) == 0 && GetWindow(h, 4) == IntPtr.Zero && OnScreen(h)
          && !(DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0)) { hit = h; return false; }
      return true; }, IntPtr.Zero);
    return hit;
  }
  public static List<IntPtr> Of(uint pid) {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); var c = new StringBuilder(64); GetClassName(h, c, 64);
      if (p == pid && c.ToString() == "Chrome_WidgetWin_1" && IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero) list.Add(h); return true; }, IntPtr.Zero);
    return list;
  }
  public static void Focus(IntPtr h) { // Windows only lets the process in front hand over the focus; a tapped Alt key counts as input
    if (h == IntPtr.Zero || !IsWindow(h)) return;
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(h);
  }
}
"@
$GWL_EXSTYLE = -20; $TOOL = 0x80; $APP = 0x40000
function Hide($wins) {
  foreach ($h in $wins) {
    $ex = [ChorusWin]::GetWindowLong($h, $GWL_EXSTYLE)
    [ChorusWin]::ShowWindow($h, 9) | Out-Null  # restore if minimised: a minimised window stops drawing
    [ChorusWin]::ShowWindow($h, 0) | Out-Null  # the taskbar only notices a style change while the window is hidden
    [ChorusWin]::SetWindowLong($h, $GWL_EXSTYLE, ($ex -bor $TOOL) -band (-bnot $APP)) | Out-Null
    [ChorusWin]::SetWindowPos($h, [IntPtr]::Zero, -32000, -32000, 1280, 900, 0x0014) | Out-Null # NOZORDER|NOACTIVATE
    [ChorusWin]::ShowWindow($h, 4) | Out-Null  # shown again (it keeps drawing), without taking the focus
  }
}
if ($mode -eq 'guard') {
  $front = [ChorusWin]::GetForegroundWindow()
  [Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
  $procId = [int]([Console]::In.ReadLine())
  for ($i = 0; $i -lt 100; $i++) { $w = [ChorusWin]::Of([uint32]$procId); if ($w.Count) { Hide $w; break }; Start-Sleep -Milliseconds 100 }
  Start-Sleep -Milliseconds 300
  $w = [ChorusWin]::Of([uint32]$procId); Hide $w  # Chrome sometimes places its window once more after the first paint
  $fg = [ChorusWin]::GetForegroundWindow()
  if ($w -contains $fg -or $fg -eq [IntPtr]::Zero) { [ChorusWin]::Focus($front) }
  Write-Output $w.Count; exit
}
if ($mode -eq 'keeper') {
  $last = [IntPtr]::Zero; $tick = 0
  while (Get-Process -Id $procId -ErrorAction SilentlyContinue) {
    $fg = [ChorusWin]::GetForegroundWindow(); $p = 0; [ChorusWin]::GetWindowThreadProcessId($fg, [ref]$p) | Out-Null
    if ($p -ne $procId) { if ($fg -ne [IntPtr]::Zero) { $last = $fg } }
    elseif (-not [ChorusWin]::OnScreen($fg)) { if ($last -eq [IntPtr]::Zero -or -not [ChorusWin]::IsWindow($last)) { $last = [ChorusWin]::Next([uint32]$procId) }; [ChorusWin]::Focus($last) }
    if (($tick++ % 7) -eq 0) { $new = @([ChorusWin]::Of([uint32]$procId) | Where-Object { [ChorusWin]::OnScreen($_) }); if ($new.Count) { Hide $new } }
    Start-Sleep -Milliseconds 150
  }
  exit
}
$wins = [ChorusWin]::Of([uint32]$procId)
if ($mode -eq 'hide') {
  $fg = [ChorusWin]::GetForegroundWindow(); Hide $wins
  if ($wins -contains $fg) { [ChorusWin]::Focus([ChorusWin]::Next([uint32]$procId)) } # you were in Chrome: back to the window below it
} else {
  foreach ($h in $wins) {
    $ex = [ChorusWin]::GetWindowLong($h, $GWL_EXSTYLE)
    [ChorusWin]::ShowWindow($h, 0) | Out-Null
    [ChorusWin]::SetWindowLong($h, $GWL_EXSTYLE, ($ex -band (-bnot $TOOL)) -bor $APP) | Out-Null
    $sw = [ChorusWin]::GetSystemMetrics(0); $sh = [ChorusWin]::GetSystemMetrics(1)
    [ChorusWin]::SetWindowPos($h, [IntPtr]::Zero, [int](($sw - 1280) / 2), [int](($sh - 900) / 2), 1280, 900, 0x0004) | Out-Null
    [ChorusWin]::ShowWindow($h, 5) | Out-Null
    [ChorusWin]::Focus($h)
  }
}
Write-Output $wins.Count
