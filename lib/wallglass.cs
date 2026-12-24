// The wallpaper behind the Kite window (lib/desktop-glass.js). The Kite window is see-through; right behind it this program keeps a
// window of its own that shows nothing but the desktop's wallpaper at that very spot, so you look through Kite at the wallpaper and not
// at the programs in between. Windows itself draws it (a DWM thumbnail of the desktop window): a live wallpaper such as Wallpaper
// Engine moves in it, and it costs no copying of pictures. The window takes no clicks and no focus and is in no list of windows.
//   wallglass.exe <handle of the Kite window> <process id of Kite>
// It writes "on" or "off" when it starts or stops showing something, "tone r g b light" (0-255, light 0-100) for the wallpaper behind
// the window now and then, and ends with Kite or when stdin closes.
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace KiteGlass {
  static class N {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] public struct PROPS { public int Flags; public RECT Dest, Source; public byte Opacity; [MarshalAs(UnmanagedType.Bool)] public bool Visible; [MarshalAs(UnmanagedType.Bool)] public bool ClientOnly; }
    public delegate void Hook(IntPtr h, uint ev, IntPtr w, int obj, int child, uint thread, uint time);
    [DllImport("dwmapi.dll")] public static extern int DwmRegisterThumbnail(IntPtr dest, IntPtr src, out IntPtr id);
    [DllImport("dwmapi.dll")] public static extern int DwmUnregisterThumbnail(IntPtr id);
    [DllImport("dwmapi.dll")] public static extern int DwmUpdateThumbnailProperties(IntPtr id, ref PROPS p);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int size);
    [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr mod, Hook cb, uint pid, uint thread, uint flags);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  }

  class Back : Form {
    readonly IntPtr kite; IntPtr thumb = IntPtr.Zero, src = IntPtr.Zero; N.RECT srcRect; bool shown; string said = "";
    readonly N.Hook hook; readonly System.Windows.Forms.Timer slow = new System.Windows.Forms.Timer();
    public Back(IntPtr k, uint pid) {
      kite = k; FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; BackColor = Color.Black; AutoScaleMode = AutoScaleMode.None;
      Bounds = new Rectangle(-32000, -32000, 10, 10); Text = "Kite glass";
      hook = delegate(IntPtr h, uint ev, IntPtr w, int obj, int child, uint th, uint tm) { if (ev == 3 || (w == kite && obj == 0)) Follow(); };
      IntPtr self = Handle;
      N.SetWinEventHook(3, 3, IntPtr.Zero, hook, 0, 0, 0);               // another window comes to the front: the order may have changed
      N.SetWinEventHook(0x8001, 0x800B, IntPtr.Zero, hook, pid, 0, 0);   // Kite: gone, shown, hidden, reordered, moved
      N.SetWinEventHook(0x16, 0x17, IntPtr.Zero, hook, pid, 0, 0);       // minimised and back
      slow.Interval = 1000; slow.Tick += delegate { Follow(); Tone(); }; slow.Start(); // Explorer started anew, another resolution, a missed event
    }
    protected override CreateParams CreateParams { get { CreateParams c = base.CreateParams; c.Style = unchecked((int)0x80000000); c.ExStyle |= 0x80 | 0x08000000 | 0x20 | 0x80000; return c; } } // popup; tool window, never active, clicks go through
    protected override bool ShowWithoutActivation { get { return true; } }
    void Say(string s) { if (s == said) return; said = s; try { Console.Out.WriteLine(s); Console.Out.Flush(); } catch { } }
    // the window the wallpaper is in: the desktop itself (Windows 11 24H2 and later, Wallpaper Engine draws inside it), or before that
    // the separate WorkerW behind the icons
    static IntPtr Desktop() {
      IntPtr p = N.FindWindow("Progman", null);
      if (p != IntPtr.Zero && N.FindWindowEx(p, IntPtr.Zero, "WorkerW", null) != IntPtr.Zero) return p;
      IntPtr w = IntPtr.Zero;
      while ((w = N.FindWindowEx(IntPtr.Zero, w, "WorkerW", null)) != IntPtr.Zero)
        if (N.FindWindowEx(w, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) { IntPtr next = N.FindWindowEx(IntPtr.Zero, w, "WorkerW", null); if (next != IntPtr.Zero && N.IsWindowVisible(next)) return next; }
      return p;
    }
    // the mean colour of the wallpaper where Kite is, and its light: half the mean, half its bright spots (text has to stay readable there): at the start, when the wallpaper changes, and once a minute (a live one)
    int toneIn = 1; Rectangle at; string tone = "";
    void Tone() {
      if (!shown || src == IntPtr.Zero || --toneIn > 0) return; toneIn = 60;
      try {
        int w = srcRect.R - srcRect.L, h = srcRect.B - srcRect.T;
        using (Bitmap full = new Bitmap(w, h, System.Drawing.Imaging.PixelFormat.Format32bppRgb)) using (Bitmap small = new Bitmap(24, 14)) {
          using (Graphics g = Graphics.FromImage(full)) { IntPtr dc = g.GetHdc(); bool ok = N.PrintWindow(src, dc, 2); g.ReleaseHdc(dc); if (!ok) return; }
          using (Graphics g = Graphics.FromImage(small)) { g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBilinear; g.DrawImage(full, new Rectangle(0, 0, 24, 14), at, GraphicsUnit.Pixel); }
          double r = 0, gg = 0, b = 0; int n = 24 * 14, k = 0; double[] ls = new double[n];
          for (int y = 0; y < 14; y++) for (int x = 0; x < 24; x++) { Color c = small.GetPixel(x, y); r += c.R; gg += c.G; b += c.B; ls[k++] = (c.R * .2126 + c.G * .7152 + c.B * .0722) / 2.55; }
          Array.Sort(ls);
          r /= n; gg /= n; b /= n;
          string t = "tone " + (int)r + " " + (int)gg + " " + (int)b + " " + (int)Math.Round(((r * .2126 + gg * .7152 + b * .0722) / 2.55 + ls[n * 9 / 10]) / 2);
          if (t != tone) { tone = t; try { Console.Out.WriteLine(t); Console.Out.Flush(); } catch { } }
        }
      } catch { }
    }
    protected override void WndProc(ref Message m) { if (m.Msg == 0x1A || m.Msg == 0x7E) toneIn = Math.Min(toneIn, 2); base.WndProc(ref m); } // settings (the wallpaper) or the screen changed
    void Off() { if (shown) { shown = false; N.SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, 0x0080 | 0x0010 | 0x0001 | 0x0002 | 0x0004); } }
    void Follow() {
      if (!N.IsWindow(kite)) { Application.Exit(); return; }
      if (!N.IsWindowVisible(kite) || N.IsIconic(kite)) { Off(); return; }
      N.RECT sr;
      if (thumb == IntPtr.Zero || !N.IsWindow(src)) {
        if (thumb != IntPtr.Zero) N.DwmUnregisterThumbnail(thumb);
        thumb = IntPtr.Zero; src = Desktop();
        if (src == IntPtr.Zero || N.DwmRegisterThumbnail(Handle, src, out thumb) != 0) { thumb = IntPtr.Zero; Off(); Say("off"); return; }
      }
      N.GetWindowRect(src, out sr); srcRect = sr;
      N.RECT r; if (N.DwmGetWindowAttribute(kite, 9, out r, 16) != 0) N.GetWindowRect(kite, out r); // as it is seen, without the invisible resize border
      int w = r.R - r.L, h = r.B - r.T; if (w < 1 || h < 1) { Off(); return; }
      N.PROPS p = new N.PROPS(); p.Flags = 1 | 2 | 4 | 8 | 16; p.Opacity = 255; p.Visible = true; p.ClientOnly = false;
      // the same spot of the desktop, one to one; parts that reach over the desktop's edge stay empty
      int l = Math.Max(r.L, sr.L), t = Math.Max(r.T, sr.T), rr = Math.Min(r.R, sr.R), b = Math.Min(r.B, sr.B);
      if (rr <= l || b <= t) { Off(); return; }
      p.Source.L = l - sr.L; p.Source.T = t - sr.T; p.Source.R = rr - sr.L; p.Source.B = b - sr.T;
      at = new Rectangle(p.Source.L, p.Source.T, rr - l, b - t);
      p.Dest.L = l - r.L; p.Dest.T = t - r.T; p.Dest.R = rr - r.L; p.Dest.B = b - r.T;
      if (N.DwmUpdateThumbnailProperties(thumb, ref p) != 0) { N.DwmUnregisterThumbnail(thumb); thumb = IntPtr.Zero; Off(); return; }
      int round = N.IsZoomed(kite) || (l == sr.L && t == sr.T && rr == sr.R && b == sr.B) ? 1 : 2; N.DwmSetWindowAttribute(Handle, 33, ref round, 4); // round corners like the window in front
      bool behind = N.GetWindow(kite, 2) == Handle;
      N.SetWindowPos(Handle, kite, r.L, r.T, w, h, (uint)(0x0010 | 0x0200 | (behind ? 0x0004 : 0) | (shown ? 0 : 0x0040)));
      shown = true; Say("on");
    }
    public void Start() { Follow(); }
  }

  static class Program {
    [STAThread] static int Main(string[] a) {
      try { N.SetProcessDpiAwarenessContext((IntPtr)(-4)); } catch { }
      if (a.Length < 2) return 1;
      IntPtr k = (IntPtr)long.Parse(a[0]); uint pid = uint.Parse(a[1]);
      Thread watch = new Thread(delegate() { try { while (Console.In.Read() >= 0) { } } catch { } Environment.Exit(0); }); watch.IsBackground = true; watch.Start();
      Back b = new Back(k, pid); System.Windows.Forms.Timer first = new System.Windows.Forms.Timer(); first.Interval = 1; first.Tick += delegate { first.Stop(); b.Start(); }; first.Start();
      Application.Run(); return 0;
    }
  }
}
