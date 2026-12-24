// Claude controls the PC (lib/computer-mcp.js, the "kite-computer" MCP server).
// One host for the whole Windows session: computer-mcp.js builds this file once into <DATA_DIR>\computer\host-<hash>.exe
// (lib/computer.ps1 -Build) and starts it detached, so the control outlives each Claude turn (the Kite Helper starts a new
// Claude process for every message). Claude sessions talk to it over a named pipe, one JSON object per line:
// { id, op, key, ... } in, { id, ok, ... } or { ev: 'stop', why } out. Started by lib/computer.ps1 without arguments it serves
// stdin/stdout instead (Claude sessions that still run the older computer-mcp.js).
// - It asks first, in a window in Kite' look: only a real click on "Ja, darf er" counts, never one sent by a program. The yes
//   belongs to that Claude session (its key) and stays until you press Esc: no time limit, and using the mouse yourself does
//   not end it.
// - It uses the real mouse pointer and moves it like a hand: a slight curve, speeding up and slowing down, real button presses,
//   typing key by key. If you move the mouse or click while Claude is in the middle of an action, the action stops before it
//   clicks somewhere wrong (a drag lets go), and Claude is told to look again; the control stays.
// - A small black pill at the top ("Kite is controlling your PC", Esc to cancel) shows that Claude has the control. It is left out of Claude's screenshots and clicks go through it.
// - Every monitor: a screenshot of one monitor or of all, coordinates across the whole desktop (per-monitor DPI aware).
// C# 5 only (the compiler of Windows PowerShell 5.1). Text outside ASCII is written as \u escapes.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace KiteComputer {
  static class W {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] public static extern short VkKeyScanW(char c);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] public static extern bool SetWindowDisplayAffinity(IntPtr h, uint a);
    [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr SetWindowsHookEx(int id, HookProc fn, IntPtr mod, uint thread);
    [DllImport("user32.dll")] public static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll")] public static extern IntPtr GetModuleHandle(string name);
    [DllImport("user32.dll")] public static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dst, ref POINT pos, ref SIZE size, IntPtr src, ref POINT srcPos, int key, ref BLEND blend, int flags);
    [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr o);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT p, uint flags);
    [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr mon, int type, out uint dx, out uint dy);
    [DllImport("winmm.dll")] public static extern uint timeBeginPeriod(uint ms);
    [DllImport("winmm.dll")] public static extern uint timeEndPeriod(uint ms);
    public delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int CX, CY; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)] public struct BLEND { public byte Op, Flags, Alpha, Format; }
    [StructLayout(LayoutKind.Sequential)] public struct MSLL { public POINT Pt; public uint Data, Flags, Time; public IntPtr Extra; }
    [StructLayout(LayoutKind.Sequential)] public struct KBDLL { public uint Vk, Scan, Flags, Time; public IntPtr Extra; }
    [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int Dx, Dy; public uint Data, Flags, Time; public IntPtr Extra; }
    [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort Vk, Scan; public uint Flags, Time; public IntPtr Extra; }
    [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT Mi; [FieldOffset(0)] public KEYBDINPUT Ki; }
    [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint Type; public UNION U; }
  }

  // Kite' colours. public/theme.js sends them (POST /api/subagents/computer/look -> <DATA_DIR>\computer-look.json) and
  // computer-mcp.js passes them along: { mode: dark|light|system, dark: { a, hi, on, two, n, s }, light: { ... } }
  // (a accent, hi its lighter step, on text on it, two the logo's second colour, n the tint of fills and lines, s the surface).
  // Without them: Orange, the standard, dark like the app.
  class Look {
    public bool Light;
    public Color A, Hi, On, Two, Card, Ink, Ink2, Dim, Line, Fill, Fill2, Shade;
    static readonly string[] DarkDef = { "#FFC61A", "#FFD75E", "#1F1600", "#58B4FF", "224,236,255", "22,33,57" };
    static readonly string[] LightDef = { "#C2410C", "#D9561C", "#FFFFFF", "#D97706", "90,45,20", "255,255,255" };
    public static Look From(Dictionary<string, object> m) {
      string mode = m != null && m.ContainsKey("mode") && m["mode"] != null ? Convert.ToString(m["mode"]) : "dark";
      bool light = mode == "light" || (mode == "system" && SystemLight());
      Dictionary<string, object> p = null; object o;
      if (m != null && m.TryGetValue(light ? "light" : "dark", out o)) p = o as Dictionary<string, object>;
      string[] d = light ? LightDef : DarkDef;
      Look k = new Look(); k.Light = light;
      k.A = Col(p, "a", d[0]); k.Hi = Col(p, "hi", d[1]); k.On = Col(p, "on", d[2]); k.Two = Col(p, "two", d[3]);
      Color n = Col(p, "n", d[4]), s = Col(p, "s", d[5]);
      if (light) {
        k.Card = Color.FromArgb(255, 255, 255, 255); k.Ink = Color.FromArgb(20, 22, 27); k.Ink2 = Color.FromArgb(45, 49, 57); k.Dim = Color.FromArgb(93, 97, 107);
        k.Line = Color.FromArgb(38, n); k.Fill = Color.FromArgb(14, n); k.Fill2 = Color.FromArgb(24, n); k.Shade = Color.FromArgb(Dark(n, 0.55));
      } else {
        k.Card = Color.FromArgb(255, s); k.Ink = Color.FromArgb(239, 240, 243); k.Ink2 = Color.FromArgb(203, 206, 214); k.Dim = Color.FromArgb(143, 147, 157);
        k.Line = Color.FromArgb(32, n); k.Fill = Color.FromArgb(17, n); k.Fill2 = Color.FromArgb(29, n); k.Shade = Color.Black;
      }
      return k;
    }
    static int Dark(Color c, double f) { return Color.FromArgb((int)(c.R * f), (int)(c.G * f), (int)(c.B * f)).ToArgb(); }
    // the island's look (the black pill at the top): black, white text, the app's colour only for the small live parts
    public Look Night() {
      Look k = new Look(); k.Light = false; k.A = Light ? Hi : A; k.Hi = Hi; k.On = On; k.Two = Two;
      k.Card = Color.Black; k.Ink = Color.White; k.Ink2 = Color.FromArgb(226, 229, 235); k.Dim = Color.FromArgb(152, 156, 165);
      k.Line = Color.FromArgb(46, 255, 255, 255); k.Fill = Color.FromArgb(20, 255, 255, 255); k.Fill2 = Color.FromArgb(36, 255, 255, 255); k.Shade = Color.Black;
      return k;
    }
    public static Color Mix(Color a, Color b, double t) { return Color.FromArgb(a.A, (int)(a.R + (b.R - a.R) * t), (int)(a.G + (b.G - a.G) * t), (int)(a.B + (b.B - a.B) * t)); }
    static Color Col(Dictionary<string, object> p, string k, string def) {
      object v; string s = p != null && p.TryGetValue(k, out v) && v != null ? Convert.ToString(v).Trim() : "";
      Color c; if (s.Length > 0 && Parse(s, out c)) return c;
      Parse(def, out c); return c;
    }
    static bool Parse(string s, out Color c) {
      c = Color.Black;
      try {
        if (s.StartsWith("#") && (s.Length == 7 || s.Length == 4)) { c = ColorTranslator.FromHtml(s); return true; }
        string[] x = s.Split(',');
        if (x.Length == 3) { c = Color.FromArgb(Chan(x[0]), Chan(x[1]), Chan(x[2])); return true; }
      } catch { }
      return false;
    }
    static int Chan(string s) { return Math.Max(0, Math.Min(255, (int)Math.Round(double.Parse(s.Trim(), System.Globalization.CultureInfo.InvariantCulture)))); }
    static bool SystemLight() {
      try { object v = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 0); return v is int && (int)v == 1; } catch { return false; }
    }
  }

  // drawing shared by the question and the bar
  static class Ui {
    public static float Scale(Point at) {
      try {
        W.POINT p = new W.POINT { X = at.X, Y = at.Y }; uint dx, dy;
        if (W.GetDpiForMonitor(W.MonitorFromPoint(p, 2), 0, out dx, out dy) == 0 && dx > 0) return dx / 96f;
      } catch { }
      try { using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) return Math.Max(1f, g.DpiX / 96f); } catch { return 1f; }
    }
    public static GraphicsPath Round(RectangleF r, float rad) {
      GraphicsPath p = new GraphicsPath(); float d = Math.Min(rad * 2, Math.Min(r.Width, r.Height));
      p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90); p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90); p.CloseFigure(); return p;
    }
    // the same with its own radius per corner (top left, top right, bottom right, bottom left)
    public static GraphicsPath Round4(RectangleF r, float tl, float tr, float br, float bl) {
      GraphicsPath p = new GraphicsPath(); float m = Math.Min(r.Width, r.Height);
      float a = Math.Max(1, Math.Min(tl * 2, m)), b = Math.Max(1, Math.Min(tr * 2, m)), c = Math.Max(1, Math.Min(br * 2, m)), d = Math.Max(1, Math.Min(bl * 2, m));
      p.AddArc(r.X, r.Y, a, a, 180, 90); p.AddArc(r.Right - b, r.Y, b, b, 270, 90); p.AddArc(r.Right - c, r.Bottom - c, c, c, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90); p.CloseFigure(); return p;
    }
    // a soft shadow: the shape drawn small, then scaled up smoothly
    public static void Shadow(Graphics g, RectangleF r, float rad, Color c, int alpha, float blur, float dy) {
      float pad = blur * 1.5f; int f = (int)Math.Max(3, blur / 2.5f);
      int w = (int)Math.Ceiling(r.Width + pad * 2), h = (int)Math.Ceiling(r.Height + pad * 2);
      using (Bitmap sm = new Bitmap(Math.Max(2, w / f), Math.Max(2, h / f), PixelFormat.Format32bppPArgb)) {
        using (Graphics sg = Graphics.FromImage(sm)) {
          sg.SmoothingMode = SmoothingMode.AntiAlias; sg.ScaleTransform((float)sm.Width / w, (float)sm.Height / h);
          using (GraphicsPath p = Round(new RectangleF(pad, pad, r.Width, r.Height), rad)) using (Brush b = new SolidBrush(Color.FromArgb(alpha, c))) sg.FillPath(b, p);
        }
        InterpolationMode im = g.InterpolationMode; g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        using (ImageAttributes ia = new ImageAttributes()) {
          ia.SetWrapMode(WrapMode.TileFlipXY);
          g.DrawImage(sm, new Rectangle((int)(r.X - pad), (int)(r.Y - pad + dy), w, h), 0, 0, sm.Width, sm.Height, GraphicsUnit.Pixel, ia);
        }
        g.InterpolationMode = im;
      }
    }
    // the app's logo (tools/mark-icons.js): a kite with a sail, a wing and a tail; the sail in the accent's lighter colour
    public static void Mark(Graphics g, float x, float y, float size, Color a, Color b) {
      float k = size / 64f;
      using (Brush sail = new SolidBrush(b)) using (Brush wing = new SolidBrush(a)) {
        g.FillPolygon(sail, new[] { new PointF(x + 48.47f * k, y + 1.28f * k), new PointF(x + 15.49f * k, y + 48.37f * k), new PointF(x + 16.86f * k, y + 5.93f * k) });
        g.FillPolygon(wing, new[] { new PointF(x + 51.32f * k, y + 3.28f * k), new PointF(x + 57.76f * k, y + 34.57f * k), new PointF(x + 18.34f * k, y + 50.37f * k) });
        g.FillPolygon(wing, new[] { new PointF(x + 11.88f * k, y + 51.02f * k), new PointF(x + 17.09f * k, y + 54.66f * k), new PointF(x + 11.45f * k, y + 62.72f * k), new PointF(x + 6.24f * k, y + 59.08f * k) });
      }
    }
    public static readonly StringFormat Wrap = MakeWrap();
    static StringFormat MakeWrap() { StringFormat f = new StringFormat(StringFormat.GenericTypographic); f.Trimming = StringTrimming.None; f.FormatFlags &= ~StringFormatFlags.LineLimit; return f; }
    public static float TextH(Graphics g, string t, Font f, float w) { return (float)Math.Ceiling(g.MeasureString(t, f, (int)Math.Max(10, w), Wrap).Height); }
    public static float TextW(Graphics g, string t, Font f) { return (float)Math.Ceiling(g.MeasureString(t, f, PointF.Empty, StringFormat.GenericTypographic).Width); }
    public static float Text(Graphics g, string t, Font f, Color c, float x, float y, float w, bool draw) {
      float h = TextH(g, t, f, w);
      if (draw) using (Brush b = new SolidBrush(c)) g.DrawString(t, f, b, new RectangleF(x, y, w, h + 4), Wrap);
      return h;
    }
    // a key cap, e.g. "Esc"
    public static float Key(Graphics g, string t, Font f, float x, float y, float h, Look k, float s, bool draw) {
      float w = TextW(g, t, f) + 14 * s;
      if (draw) {
        RectangleF r = new RectangleF(x, y, w, h);
        using (GraphicsPath p = Round(r, 6 * s)) {
          using (Brush b = new SolidBrush(k.Fill2)) g.FillPath(b, p);
          using (Pen e = new Pen(k.Line, 1f * s)) g.DrawPath(e, p);
        }
        using (Pen e = new Pen(k.Line, 1.5f * s)) g.DrawLine(e, x + 5 * s, y + h - 0.75f * s, x + w - 5 * s, y + h - 0.75f * s);
        using (StringFormat sf = new StringFormat(StringFormat.GenericTypographic) { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
        using (Brush b = new SolidBrush(k.Ink)) g.DrawString(t, f, b, new RectangleF(x, y - 0.5f * s, w, h), sf);
      }
      return w;
    }
    public static Font Face(float px, bool bold) {
      try { Font f = new Font(bold ? "Segoe UI Semibold" : "Segoe UI", px, FontStyle.Regular, GraphicsUnit.Pixel); return f; }
      catch { return new Font(FontFamily.GenericSansSerif, px, bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel); }
    }
    // shows a 32-bit picture as a see-through window (per-pixel alpha)
    public static void Blit(IntPtr h, Bitmap b, int x, int y, byte alpha) {
      IntPtr screen = W.GetDC(IntPtr.Zero), mem = W.CreateCompatibleDC(screen), hb = b.GetHbitmap(Color.FromArgb(0)), old = W.SelectObject(mem, hb);
      W.POINT pos = new W.POINT { X = x, Y = y }, src = new W.POINT(); W.SIZE size = new W.SIZE { CX = b.Width, CY = b.Height };
      W.BLEND bl = new W.BLEND { Op = 0, Flags = 0, Alpha = alpha, Format = 1 };
      W.UpdateLayeredWindow(h, screen, ref pos, ref size, mem, ref src, 0, ref bl, 2);
      W.SelectObject(mem, old); W.DeleteObject(hb); W.DeleteDC(mem); W.ReleaseDC(IntPtr.Zero, screen);
    }
  }

  // "Claude moechte deinen PC steuern": Nein / Ja, darf er. Drawn like a Kite card. Only a real click of yours counts (and only
  // from half a second after it appeared, so a click that was already on its way does not answer it); Esc = Nein.
  class Ask : Form {
    public bool? Answer;
    readonly Look lk; readonly float s; readonly string who, why, other;
    readonly Font fTitle, fWho, fBody, fLabel, fSmall, fKey, fBtn;
    readonly int bw, bh; readonly float margin; readonly RectangleF card; RectangleF yesR, noR;
    readonly Point pos; int hover, press, alpha, shownAt; bool pressReal;
    System.Windows.Forms.Timer anim;
    const float CardW = 440;

    public Ask(string who, string why, string other, Look lk) {
      this.who = who; this.why = why ?? ""; this.other = other ?? ""; this.lk = lk;
      FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = true; StartPosition = FormStartPosition.Manual; TopMost = true; AutoScaleMode = AutoScaleMode.None;
      Text = "Claude möchte deinen PC steuern"; KeyPreview = true;
      W.POINT c; W.GetCursorPos(out c); Point at = new Point(c.X, c.Y);
      s = Ui.Scale(at);
      fTitle = Ui.Face(17 * s, true); fWho = Ui.Face(12.5f * s, false); fBody = Ui.Face(13.5f * s, false); fLabel = Ui.Face(10.5f * s, true);
      fSmall = Ui.Face(12.5f * s, false); fKey = Ui.Face(11.5f * s, true); fBtn = Ui.Face(13.5f * s, true);
      margin = 44 * s;
      float h;
      using (Bitmap t = new Bitmap(1, 1)) using (Graphics g = Graphics.FromImage(t)) { g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit; h = Content(g, margin, margin, false); }
      card = new RectangleF(margin, margin, CardW * s, h);
      bw = (int)Math.Ceiling(card.Width + margin * 2); bh = (int)Math.Ceiling(card.Height + margin * 2);
      Rectangle wa = Screen.FromPoint(at).WorkingArea;
      pos = new Point(wa.X + (wa.Width - bw) / 2, wa.Y + Math.Max(0, (wa.Height - bh) / 2 - (int)(24 * s)));
      Bounds = new Rectangle(pos, new Size(bw, bh));
    }
    protected override CreateParams CreateParams { get { CreateParams p = base.CreateParams; p.ExStyle |= 0x80000; return p; } } // layered
    protected override void OnLoad(EventArgs e) {
      base.OnLoad(e);
      shownAt = Environment.TickCount; alpha = 0; Draw();
      anim = new System.Windows.Forms.Timer { Interval = 15 };
      anim.Tick += delegate { alpha = Math.Min(255, alpha + 32); Draw(); if (alpha >= 255) anim.Stop(); };
      anim.Start();
      Activate(); W.SetForegroundWindow(Handle);
    }
    protected override void OnFormClosed(FormClosedEventArgs e) {
      if (anim != null) anim.Stop();
      foreach (Font f in new[] { fTitle, fWho, fBody, fLabel, fSmall, fKey, fBtn }) f.Dispose();
      base.OnFormClosed(e);
    }

    int Hit(Point p) { return yesR.Contains(p) ? 1 : noR.Contains(p) ? 2 : 0; }
    protected override void OnMouseMove(MouseEventArgs e) {
      int h = Hit(e.Location);
      if (h != hover) { hover = h; Cursor = h != 0 ? Cursors.Hand : Cursors.Default; Draw(); }
      base.OnMouseMove(e);
    }
    protected override void OnMouseLeave(EventArgs e) { if (hover != 0) { hover = 0; Draw(); } base.OnMouseLeave(e); }
    protected override void OnMouseDown(MouseEventArgs e) {
      if (e.Button == MouseButtons.Left) { press = Hit(e.Location); pressReal = Host.RealClick() && Environment.TickCount - shownAt > 500; if (press != 0) Draw(); }
      base.OnMouseDown(e);
    }
    protected override void OnMouseUp(MouseEventArgs e) {
      if (e.Button == MouseButtons.Left) {
        int h = Hit(e.Location), was = press; press = 0; Draw();
        if (h != 0 && h == was && pressReal && Host.RealClick()) { Done(h == 1); return; }
      }
      base.OnMouseUp(e);
    }
    protected override void OnKeyDown(KeyEventArgs e) { if (e.KeyCode == Keys.Escape && Host.RealKey()) { Done(false); return; } base.OnKeyDown(e); }
    void Done(bool v) { if (Answer.HasValue) return; Answer = v; Close(); }

    void Draw() {
      if (!IsHandleCreated) return;
      using (Bitmap b = Render()) Ui.Blit(Handle, b, pos.X, pos.Y, (byte)alpha);
    }
    public Bitmap Render() {
      Bitmap b = new Bitmap(bw, bh, PixelFormat.Format32bppArgb);
      using (Graphics g = Graphics.FromImage(b)) {
        g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit; g.Clear(Color.Transparent);
        float rad = 18 * s;
        Ui.Shadow(g, card, rad, lk.Shade, lk.Light ? 46 : 120, 30 * s, 12 * s);
        using (GraphicsPath p = Ui.Round(card, rad)) {
          using (Brush f = new SolidBrush(lk.Card)) g.FillPath(f, p);
          g.SetClip(p); // the accent's light in the top corner, as behind the app
          using (GraphicsPath gp = new GraphicsPath()) {
            gp.AddEllipse(new RectangleF(card.X - 140 * s, card.Y - 190 * s, 420 * s, 330 * s));
            using (PathGradientBrush pb = new PathGradientBrush(gp)) { pb.CenterColor = Color.FromArgb(lk.Light ? 26 : 40, lk.A); pb.SurroundColors = new[] { Color.FromArgb(0, lk.A) }; g.FillPath(pb, gp); }
          }
          g.ResetClip();
          using (Pen e = new Pen(lk.Line, 1f * s)) g.DrawPath(e, p);
        }
        Content(g, card.X, card.Y, true);
      }
      return b;
    }
    // lays out (and with draw, paints) the card's content; returns its height
    float Content(Graphics g, float x0, float y0, bool draw) {
      float pad = 26 * s, x = x0 + pad, y = y0 + pad, inner = CardW * s - pad * 2;
      float mk = 34 * s, tx = x + mk + 14 * s, tw = inner - mk - 14 * s;
      string title = "Claude möchte deinen PC steuern";
      float th = Ui.TextH(g, title, fTitle, tw), wh = Ui.TextH(g, who, fWho, tw), hh = th + 3 * s + wh, ty = y + Math.Max(0, (mk - hh) / 2);
      if (draw) { Ui.Mark(g, x, y + Math.Max(0, (hh - mk) / 2), mk, lk.A, lk.Two); Ui.Text(g, title, fTitle, lk.Ink, tx, ty, tw, true); Ui.Text(g, who, fWho, lk.Dim, tx, ty + th + 3 * s, tw, true); }
      y += Math.Max(mk, hh) + 18 * s;
      y += Ui.Text(g, "Claude bewegt dann deinen Mauszeiger, klickt und tippt für dich und sieht dabei deinen Bildschirm.", fBody, lk.Ink2, x, y, inner, draw) + 16 * s;
      if (why.Length > 0) {
        float bp = 14 * s, lh = Ui.TextH(g, "AUFGABE", fLabel, inner), qh = Ui.TextH(g, why, fBody, inner - bp * 2), boxH = 12 * s + lh + 5 * s + qh + 13 * s;
        if (draw) {
          using (GraphicsPath p = Ui.Round(new RectangleF(x, y, inner, boxH), 12 * s)) { using (Brush f = new SolidBrush(lk.Fill)) g.FillPath(f, p); using (Pen e = new Pen(lk.Line, 1f * s)) g.DrawPath(e, p); }
          Ui.Text(g, "AUFGABE", fLabel, lk.Dim, x + bp, y + 12 * s, inner - bp * 2, true);
          Ui.Text(g, why, fBody, lk.Ink, x + bp, y + 12 * s + lh + 5 * s, inner - bp * 2, true);
        }
        y += boxH + 16 * s;
      }
      if (other.Length > 0) y += Ui.Text(g, "Gerade steuert " + other + " deinen PC. Mit „Ja“ übernimmt diese Sitzung.", fSmall, lk.Hi, x, y, inner, draw) + 12 * s;
      float kh = 22 * s, kw = Ui.Key(g, "Esc", fKey, x, y, kh, lk, s, draw), ex = x + kw + 10 * s, ew = inner - kw - 10 * s;
      float line = fSmall.GetHeight(g);
      float eh = Ui.Text(g, "beendet die Steuerung jederzeit. Bis dahin bleibt Claude dran, auch über mehrere Aufträge.", fSmall, lk.Dim, ex, y + Math.Max(0, (kh - line) / 2), ew, draw);
      y += Math.Max(kh, eh + Math.Max(0, (kh - line) / 2)) + 24 * s;
      float bh2 = 38 * s, yesW = Math.Max(126 * s, Ui.TextW(g, "Ja, darf er", fBtn) + 40 * s), noW = Math.Max(96 * s, Ui.TextW(g, "Nein", fBtn) + 40 * s);
      yesR = new RectangleF(x0 + CardW * s - pad - yesW, y, yesW, bh2); noR = new RectangleF(yesR.X - 10 * s - noW, y, noW, bh2);
      if (draw) { Button(g, noR, "Nein", false, hover == 2, press == 2); Button(g, yesR, "Ja, darf er", true, hover == 1, press == 1); }
      y += bh2 + pad;
      return y - y0;
    }
    void Button(Graphics g, RectangleF r, string t, bool main, bool hot, bool down) {
      using (GraphicsPath p = Ui.Round(r, r.Height / 2)) {
        Color bg = main ? (down ? Look.Mix(lk.A, Color.Black, 0.12) : hot ? lk.Hi : lk.A) : (down ? lk.Line : hot ? lk.Fill2 : lk.Fill);
        using (Brush f = new SolidBrush(bg)) g.FillPath(f, p);
        if (!main) using (Pen e = new Pen(lk.Line, 1f * s)) g.DrawPath(e, p);
      }
      using (StringFormat sf = new StringFormat(StringFormat.GenericTypographic) { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
      using (Brush b = new SolidBrush(main ? lk.On : lk.Ink)) g.DrawString(t, fBtn, b, new RectangleF(r.X, r.Y - 0.5f * s, r.Width, r.Height), sf);
    }
  }

  // the black pill at the top in the middle, like the iPhone's Dynamic Island: the kite, "Kite is controlling your PC", Esc to cancel.
  // The Bar draws it while Claude has the control; Kite's card (PilotCard) draws it too and opens it up for a moment when there is news.
  static class Island {
    public const string Title = "Kite is controlling your PC", Cancel = "to cancel";
    public const float H = 38, Pad = 14, Rest = 32; // height, side padding, room at the right end for what it is doing (padding included)
    public static float Width(Graphics g, string title, bool esc, Font fT, Font fK, Font fH, Look lk, float s) {
      float w = Pad * s + 16 * s + 9 * s + Ui.TextW(g, title, fT);
      if (esc) w += 14 * s + Ui.Key(g, "Esc", fK, 0, 0, 20 * s, lk, s, false) + 6 * s + Ui.TextW(g, Cancel, fH);
      return w + 12 * s + Rest * s;
    }
    public static void Row(Graphics g, float x, float cy, string title, bool esc, Font fT, Font fK, Font fH, Look lk, float s, float tilt, float wave, float bob) {
      PilotCard.Kite(g, x + 1.5f * s, cy - 9 * s + bob, 16 * s, tilt, wave, lk, s);
      x += 16 * s + 9 * s;
      float lt = fT.GetHeight(g);
      using (Brush b = new SolidBrush(lk.Ink)) g.DrawString(title, fT, b, x, cy - lt / 2, StringFormat.GenericTypographic);
      if (!esc) return;
      x += Ui.TextW(g, title, fT) + 14 * s; float kh = 20 * s;
      x += Ui.Key(g, "Esc", fK, x, cy - kh / 2, kh, lk, s, true) + 6 * s;
      float lh = fH.GetHeight(g);
      using (Brush b = new SolidBrush(lk.Dim)) g.DrawString(Cancel, fH, b, x, cy - lh / 2, StringFormat.GenericTypographic);
    }
    public static void Body(Graphics g, RectangleF r, float rad, float s, float alpha) {
      Ui.Shadow(g, r, rad, Color.Black, (int)(80 * alpha), 14 * s, 4 * s);
      using (GraphicsPath p = Ui.Round(r, rad)) using (Brush f = new SolidBrush(Color.FromArgb(255, 0, 0, 0))) g.FillPath(f, p);
    }
    public static void Edge(Graphics g, RectangleF r, float rad, float s) { // a faint rim, so it still shows on a black screen
      using (GraphicsPath p = Ui.Round(r, rad)) using (Pen e = new Pen(Color.FromArgb(26, 255, 255, 255), 1f * s)) g.DrawPath(e, p);
    }
    public static int Top(Rectangle wa, float s) { return wa.Y + (int)(6 * s); }
  }

  // the island while Claude has the control (also from the Helper, without Kite's card). Clicks go through it, and it is not in
  // Claude's screenshots. While Claude acts, the dot at its right end pulses.
  class Bar : Form {
    public Bar() { FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; TopMost = true; AutoScaleMode = AutoScaleMode.None; Bounds = new Rectangle(-32000, -32000, 1, 1); }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get { CreateParams p = base.CreateParams; p.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x8000000 | 0x8; return p; } } // layered, click-through, toolwindow, noactivate, topmost
    public void DrawBar(Look lk, float phase) {
      Rectangle at;
      using (Bitmap b = RenderBar(lk, phase, out at)) {
        if (Bounds != at) Bounds = at;
        Ui.Blit(Handle, b, at.X, at.Y, 255);
      }
    }
    public static Bitmap RenderBar(Look look, float phase, out Rectangle at) {
      Look lk = look.Night();
      Rectangle wa = Screen.PrimaryScreen.WorkingArea;
      float s = Ui.Scale(new Point(wa.X + wa.Width / 2, wa.Y + 10));
      using (Font fT = Ui.Face(13f * s, true)) using (Font fH = Ui.Face(12.5f * s, false)) using (Font fK = Ui.Face(10.5f * s, true))
      using (Bitmap t = new Bitmap(1, 1)) using (Graphics mg = Graphics.FromImage(t)) {
        float m = 16 * s, h = Island.H * s, dot = 8 * s;
        float pw = Island.Width(mg, Island.Title, true, fT, fK, fH, lk, s);
        int bw = (int)Math.Ceiling(pw + m * 2), bh = (int)Math.Ceiling(h + m * 2);
        Bitmap b = new Bitmap(bw, bh, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(b)) {
          g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit; g.PixelOffsetMode = PixelOffsetMode.HighQuality; g.Clear(Color.Transparent);
          RectangleF r = new RectangleF(m, m, pw, h);
          Island.Body(g, r, h / 2, s, 1);
          float cy = r.Y + h / 2;
          Island.Row(g, r.X + Island.Pad * s, cy, Island.Title, true, fT, fK, fH, lk, s, 0, 0, 0);
          float dx = r.Right - Island.Pad * s - 4 * s - dot; // the dot at the right end, a ring around it while Claude acts
          if (phase >= 0) { float rr = dot / 2 + phase * 6 * s; using (Brush rb = new SolidBrush(Color.FromArgb((int)(120 * (1 - phase)), lk.A))) g.FillEllipse(rb, dx + dot / 2 - rr, cy - rr, rr * 2, rr * 2); }
          using (Brush db = new SolidBrush(lk.A)) g.FillEllipse(db, dx, cy - dot / 2, dot, dot);
          Island.Edge(g, r, h / 2, s);
        }
        at = new Rectangle(wa.X + (wa.Width - bw) / 2, Island.Top(wa, s) - (int)m, bw, bh);
        return b;
      }
    }
  }

  // Kite's own pointer (lib/pilot.js): a white arrow outlined in the app's colour with a little "Kite" tag, like someone else's pointer
  // in a remote session. It glides at 60 fps on a slight curve, speeding up and slowing down like a hand (a touch past a far target,
  // then back), leans a little into the move, rests with a tiny drift (a hand on the mouse), squeezes when it clicks (with a ring),
  // and the tag says what it does ("typing", "scrolling", the keys it presses). What Kite answers sits right next to it, white on
  // black, in the tag's place. Clicks go through it; it is not in Claude's screenshots.
  class KiteCursor : Form {
    public Look Lk = Look.From(null);
    public bool Live;
    string said = ""; long saidAt; string doing = ""; long doingEnd = -1;
    float x, y, fx, fy, cx, cy, ox, oy, tx, ty; int travelMs = 1; bool travelling; float split = 1;
    float shown, target, bub, bubTarget, pulse = -1, press, lean, rest = 1, lastX, lastY; double lastT = -1;
    readonly Stopwatch tw = new Stopwatch(), clock = Stopwatch.StartNew();
    readonly Random rnd = new Random();
    System.Windows.Forms.Timer anim;
    public KiteCursor() { FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; TopMost = true; AutoScaleMode = AutoScaleMode.None; Bounds = new Rectangle(-32000, -32000, 1, 1); }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get { CreateParams p = base.CreateParams; p.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x8000000 | 0x8; return p; } } // layered, click-through, toolwindow, noactivate, topmost
    public Point Pos { get { return new Point((int)Math.Round(tx), (int)Math.Round(ty)); } }

    // it comes in from a little off and glides to its place
    public void Appear(int px, int py) {
      bool fresh = !Visible || target <= 0;
      target = 1; if (!Visible) { shown = 0; Show(); }
      if (fresh) { x = px + 34; y = py + 22; travelling = false; rest = 0; Travel(px, py, 420); } else Kick();
    }
    public void Disappear() { target = 0; Kick(); }
    // to (nx, ny) in ms: a quadratic curve bent a little to one side, min-jerk timing; on a far move a few pixels past, then back
    public void Travel(int nx, int ny, int ms) {
      PointF d0 = Drift(); fx = x + d0.X; fy = y + d0.Y; tx = nx; ty = ny; travelMs = Math.Max(1, ms);
      float dx = tx - fx, dy = ty - fy, d = (float)Math.Sqrt(dx * dx + dy * dy);
      float bend = d < 40 ? 0 : Math.Min(80f, d * (0.05f + (float)rnd.NextDouble() * 0.08f)) * (rnd.Next(2) == 0 ? -1 : 1);
      cx = (fx + tx) / 2 + (d > 0 ? -dy / d * bend : 0); cy = (fy + ty) / 2 + (d > 0 ? dx / d * bend : 0);
      float ov = d > 220 ? Math.Min(9f, d * 0.012f) : 0, ex = tx - cx, ey = ty - cy, el = (float)Math.Sqrt(ex * ex + ey * ey);
      if (el < 1) { ex = dx; ey = dy; el = Math.Max(1, d); }
      ox = tx + ex / el * ov; oy = ty + ey / el * ov; split = ov > 0 ? 0.84f : 1;
      x = fx; y = fy; lastX = x; lastY = y; rest = 0; tw.Reset(); tw.Start(); travelling = true; Kick();
    }
    public void Jump(int nx, int ny) { travelling = false; x = tx = nx; y = ty = ny; lastX = x; lastY = y; rest = 0; Kick(); }
    public void Pulse() { pulse = 0; press = 1; Kick(); }
    // what it does, on its tag; "" lets the tag go back to "Kite" a moment later
    public void Doing(string t) {
      t = (t ?? "").Trim();
      if (t.Length > 0) { doing = t; doingEnd = -1; } else if (doing.Length > 0) doingEnd = clock.ElapsedMilliseconds + 700;
      Kick();
    }
    public void Say(string t) {
      t = (t ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
      if (t != said) { said = t; saidAt = Environment.TickCount; layKey = ""; }
      bubTarget = t.Length > 0 ? 1 : 0; Kick();
    }
    public void Kick() {
      if (!IsHandleCreated) return;
      if (anim == null) { anim = new System.Windows.Forms.Timer { Interval = 15 }; anim.Tick += delegate { Frame(); }; }
      anim.Interval = 15; if (!anim.Enabled) anim.Start();
    }
    static float MinJerk(float k) { k = Math.Max(0, Math.Min(1, k)); return k * k * k * (10 - 15 * k + 6 * k * k); }
    // a hand resting on the mouse: a drift of a pixel or two, faded in after a move
    PointF Drift() {
      float t = (float)clock.Elapsed.TotalSeconds, s = fs > 0 ? fs : 1;
      return new PointF(((float)Math.Sin(t * 0.83) * 1.5f + (float)Math.Sin(t * 1.97 + 0.7) * 0.6f) * s * rest,
                        ((float)Math.Sin(t * 1.13 + 1.3) * 1.2f + (float)Math.Sin(t * 2.31) * 0.5f) * s * rest);
    }
    void Frame() {
      if (!Visible) { anim.Stop(); return; }
      double now = clock.Elapsed.TotalSeconds; float dt = lastT < 0 ? 0.016f : (float)Math.Max(0.001, Math.Min(0.05, now - lastT)); lastT = now;
      if (travelling) {
        float k = (float)tw.Elapsed.TotalMilliseconds / travelMs;
        if (k >= 1) { travelling = false; x = tx; y = ty; }
        else if (k < split) { float e = MinJerk(k / split), u = 1 - e; x = u * u * fx + 2 * u * e * cx + e * e * ox; y = u * u * fy + 2 * u * e * cy + e * e * oy; }
        else { float e = MinJerk((k - split) / (1 - split)); x = ox + (tx - ox) * e; y = oy + (ty - oy) * e; }
      } else rest = Math.Min(1, rest + dt / 0.8f);
      // lean into the move (a few degrees, from the sideways speed), and back when it stops
      float vx = (x - lastX) / dt; lastX = x; lastY = y;
      float want = travelling ? Math.Max(-7f, Math.Min(7f, vx / 260f)) : 0;
      lean += (want - lean) * Math.Min(1, dt * 12);
      if (doingEnd >= 0 && clock.ElapsedMilliseconds > doingEnd) { doing = ""; doingEnd = -1; }
      shown = target > shown ? Math.Min(target, shown + dt * 6) : Math.Max(target, shown - dt * 5);
      if (!Live && bubTarget > 0 && Environment.TickCount - saidAt > 9000) bubTarget = 0; // the answer stays a while, then floats away
      bub = bubTarget > bub ? Math.Min(bubTarget, bub + dt * 6) : Math.Max(bubTarget, bub - dt * 4);
      if (pulse >= 0) { pulse += dt / 0.38f; if (pulse > 1) pulse = -1; }
      if (press > 0) press = Math.Max(0, press - dt / 0.16f);
      if (shown <= 0 && target <= 0) { anim.Stop(); Hide(); return; }
      Rectangle at; using (Bitmap b = Render(out at)) Ui.Blit(Handle, b, at.X, at.Y, (byte)(Math.Min(1, shown) * 255));
      bool busy = travelling || pulse >= 0 || press > 0 || shown != target || bub != bubTarget || Math.Abs(lean) > 0.05f || rest < 1;
      anim.Interval = busy ? 15 : 33; // at rest only the drift moves
    }

    float fs = -1; Font fTag, fSay; string layKey = "", lSaid = ""; SizeF sayBox;
    public Bitmap Render(out Rectangle at) {
      PointF dr = travelling ? PointF.Empty : Drift();
      PointF hp = new PointF(x + dr.X, y + dr.Y);
      float s = Ui.Scale(new Point((int)Math.Round(hp.X), (int)Math.Round(hp.Y)));
      if (fs != s) { if (fTag != null) { fTag.Dispose(); fSay.Dispose(); } fs = s; fTag = Ui.Face(10.5f * s, true); fSay = Ui.Face(14f * s, false); layKey = ""; }
      float a = 1.3f * s, maxW = 300 * s, padB = 11 * s;
      if (layKey != said + "|" + s) {
        layKey = said + "|" + s;
        using (Bitmap t1 = new Bitmap(1, 1)) using (Graphics mg = Graphics.FromImage(t1)) {
          mg.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
          string t = said; float lineMax = fSay.GetHeight(mg) * 5 + 2; bool cut = false;
          for (int i = 0; i < 80 && t.Length > 0 && Ui.TextH(mg, (cut ? "…" : "") + t, fSay, maxW) > lineMax; i++) { int sp = t.IndexOf(' ', Math.Min(t.Length - 1, Math.Max(1, t.Length / 8))); t = sp > 0 ? t.Substring(sp + 1) : t.Substring(Math.Min(t.Length, 12)); cut = true; }
          lSaid = (cut ? "…" : "") + t;
          float w = Math.Min(maxW, Ui.TextW(mg, lSaid, fSay) + 2), h = lSaid.Length > 0 ? Ui.TextH(mg, lSaid, fSay, maxW) : 0;
          if (w >= maxW - 1) w = maxW;
          sayBox = new SizeF(w + padB * 2, h + padB * 1.45f);
        }
      }
      // where the parts go, on the screen: the arrow at the point, the tag at its lower right; the answer right next to the pointer,
      // in the tag's place (the tag gives way to it), flipped to the left or above near an edge of the screen
      Rectangle wa = Screen.FromPoint(new Point((int)hp.X, (int)hp.Y)).WorkingArea;
      string tagText = doing.Length > 0 ? "Kite · " + doing : "Kite";
      float tagW, tagH = 18 * s;
      using (Bitmap t2 = new Bitmap(1, 1)) using (Graphics mg = Graphics.FromImage(t2)) tagW = Ui.TextW(mg, tagText, fTag) + 16 * s;
      RectangleF arrow = new RectangleF(hp.X - 4 * s, hp.Y - 4 * s, 15 * a, 23 * a);
      RectangleF tag = new RectangleF(hp.X + 11 * a, hp.Y + 15 * a, tagW, tagH);
      bool left = hp.X + 11 * a + sayBox.Width > wa.Right - 8 * s, up = hp.Y + 15 * a + sayBox.Height > wa.Bottom - 8 * s;
      float bx = left ? hp.X - sayBox.Width - 5 * s : hp.X + (up ? 8 * s : 11 * a), by = up ? hp.Y - sayBox.Height - 6 * s : hp.Y + 15 * a;
      float slide = (1 - bub) * 5 * s * (up ? -1 : 1);
      RectangleF bubble = new RectangleF(bx, by - slide, sayBox.Width, sayBox.Height);
      bool hasBub = bub > 0.01f && lSaid.Length > 0;
      float ring = 24 * s;
      RectangleF all = RectangleF.Union(RectangleF.Union(arrow, tag), new RectangleF(hp.X - ring, hp.Y - ring, ring * 2, ring * 2));
      if (hasBub) all = RectangleF.Union(all, bubble);
      float m = 18 * s; int bx0 = (int)Math.Floor(all.X - m), by0 = (int)Math.Floor(all.Y - m);
      int bw = (int)Math.Ceiling(all.Right + m) - bx0, bh = (int)Math.Ceiling(all.Bottom + m) - by0;
      Bitmap b = new Bitmap(Math.Max(1, bw), Math.Max(1, bh), PixelFormat.Format32bppArgb);
      using (Graphics g = Graphics.FromImage(b)) {
        g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit; g.PixelOffsetMode = PixelOffsetMode.HighQuality; g.Clear(Color.Transparent);
        g.TranslateTransform(-bx0, -by0);
        Look lk = Lk;
        if (pulse >= 0) { // the click: a ring that grows and fades, and a soft dot under it
          float pe = 1 - (1 - pulse) * (1 - pulse), r = (4 + 18 * pe) * s;
          using (Pen rp = new Pen(Color.FromArgb((int)(210 * (1 - pulse)), lk.A), 2.2f * s * (1 - pulse * 0.5f))) g.DrawEllipse(rp, hp.X - r, hp.Y - r, r * 2, r * 2);
          float r2 = 7 * s * (1 - pulse); using (Brush fb = new SolidBrush(Color.FromArgb((int)(70 * (1 - pulse)), lk.A))) g.FillEllipse(fb, hp.X - r2, hp.Y - r2, r2 * 2, r2 * 2);
        }
        // the tag, fading out while the answer takes its place
        float tagA = hasBub ? 1 - bub : 1;
        if (tagA > 0.01f) {
          using (GraphicsPath p = Ui.Round(tag, tagH / 2)) using (Brush f = new SolidBrush(Color.FromArgb((int)(tagA * 255), lk.A))) g.FillPath(f, p);
          using (StringFormat sf = new StringFormat(StringFormat.GenericTypographic) { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
          using (Brush tb = new SolidBrush(Color.FromArgb((int)(tagA * 255), lk.On))) g.DrawString(tagText, fTag, tb, new RectangleF(tag.X, tag.Y - 0.5f * s, tag.Width, tag.Height), sf);
        }
        if (hasBub) { // the answer: black, white text, the corner toward the pointer tucked in
          int al = (int)(bub * 255); float big = 13 * s, small = 4 * s;
          float tl = !left && !up ? small : big, tr = left && !up ? small : big, br = left && up ? small : big, bl = !left && up ? small : big;
          Ui.Shadow(g, bubble, big, Color.Black, (int)((lk.Light ? 55 : 95) * bub), 12 * s, 4 * s);
          using (GraphicsPath p = Ui.Round4(bubble, tl, tr, br, bl)) {
            using (Brush f = new SolidBrush(Color.FromArgb((int)(bub * 245), 0, 0, 0))) g.FillPath(f, p);
            using (Pen e = new Pen(Color.FromArgb((int)(bub * 26), 255, 255, 255), 1f * s)) g.DrawPath(e, p);
          }
          Ui.Text(g, lSaid, fSay, Color.FromArgb(al, 255, 255, 255), bubble.X + padB, bubble.Y + padB * 0.72f, sayBox.Width - padB * 2, true);
        }
        // the arrow: white inside, the app's colour around it, a soft shadow below; leaning a little, squeezed while it clicks
        float squeeze = press > 0 ? 1 - 0.16f * (float)Math.Sin(Math.PI * (1 - press)) : 1;
        GraphicsState gs = g.Save();
        g.TranslateTransform(hp.X, hp.Y); g.RotateTransform(lean); g.ScaleTransform(squeeze, squeeze);
        PointF[] arr = { new PointF(0, 0), new PointF(0, 17), new PointF(4.2f, 13.2f), new PointF(7, 19.6f), new PointF(10, 18.3f), new PointF(7.3f, 12.1f), new PointF(12.6f, 12.1f) };
        PointF[] pa = new PointF[arr.Length], sh = new PointF[arr.Length];
        float lift = 1 + (travelling ? 0.6f : 0); // a little higher off the screen while it moves
        for (int i = 0; i < arr.Length; i++) { pa[i] = new PointF(arr[i].X * a, arr[i].Y * a); sh[i] = new PointF(pa[i].X + 1.2f * s * lift, pa[i].Y + 2f * s * lift); }
        using (Brush sb = new SolidBrush(Color.FromArgb(lk.Light ? 50 : 90, 0, 0, 0))) g.FillPolygon(sb, sh);
        using (Brush wb = new SolidBrush(Color.White)) g.FillPolygon(wb, pa);
        using (Pen op = new Pen(lk.A, 1.9f * s)) { op.LineJoin = LineJoin.Round; g.DrawPolygon(op, pa); }
        g.Restore(gs);
      }
      at = new Rectangle(bx0, by0, bw, bh);
      return b;
    }
    // for the preview
    public void Place(int px, int py, string t, float pulseAt) { x = tx = px; y = ty = py; travelling = false; rest = 0; shown = target = 1; said = (t ?? ""); layKey = ""; bub = bubTarget = said.Length > 0 ? 1 : 0; pulse = pulseAt; press = pulseAt >= 0 ? 0.5f : 0; }
    public void PlaceDoing(string t) { doing = t ?? ""; doingEnd = -1; }
  }

  // Kite (lib/pilot.js): while you talk to Kite it sits at the top in the middle as the island (see Island): a small black
  // pill with the kite (it flutters while Kite works), "Kite is controlling your PC  Esc to cancel" and what it is doing at the right
  // end. Like the iPhone's Dynamic Island it opens up for a moment when there is news (what you said; the mode after Ctrl+Alt+M/V;
  // the keys when Kite starts) and closes again. What Kite answers goes in the bubble at its pointer (KiteCursor).
  // Clicks go through it; it is not in Claude's screenshots.
  class PilotCard : Form {
    public string State = "listening", Mode = "fast", Heard = "", Said = "", Step = "";
    public bool Voice = true, Control, Busy;
    public Look Lk = Look.From(null);
    float shown, target, curW = -1, curH = -1;
    readonly Stopwatch clock = Stopwatch.StartNew();
    double openUntil = -1; int openWhat = 2; // opened: 1 = what you said, 2 = mode and keys
    string seenHeard = "", seenMode = "";
    System.Windows.Forms.Timer anim;
    public PilotCard() { FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; TopMost = true; AutoScaleMode = AutoScaleMode.None; Bounds = new Rectangle(-32000, -32000, 1, 1); }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get { CreateParams p = base.CreateParams; p.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x8000000 | 0x8; return p; } } // layered, click-through, toolwindow, noactivate, topmost
    bool Live { get { return Busy || State == "thinking" || State == "acting" || State == "speaking" || State == "connecting"; } }

    // shown or not: it glides in (fade, a short slide down, growing out of a smaller pill) and out; when it comes it shows the keys
    public void SetShown(bool on) {
      target = on ? 1 : 0;
      if (on && !Visible) { shown = 0; curW = -1; curH = -1; seenHeard = Heard; seenMode = Mode + Voice; Open(2, 6); Show(); }
      Kick();
    }
    void Open(int what, double sec) { openWhat = what; openUntil = clock.Elapsed.TotalSeconds + sec; layKey = ""; }
    bool Opened { get { return clock.Elapsed.TotalSeconds < openUntil; } }
    void Watch() { // news opens it: something you said, another mode
      if (Heard != seenHeard) { seenHeard = Heard; if (Heard.Length > 0) Open(1, 5); }
      string md = Mode + Voice; if (md != seenMode) { seenMode = md; Open(2, 3.5); }
      if (openWhat == 1 && Opened && State == "thinking") openUntil = Math.Max(openUntil, clock.Elapsed.TotalSeconds + 1.5); // open while Kite thinks about it
    }
    // something changed: animate (60 fps while moving or working, slower while it only listens)
    public void Kick() {
      if (!IsHandleCreated) return;
      if (anim == null) { anim = new System.Windows.Forms.Timer(); anim.Tick += delegate { Frame(); }; }
      anim.Interval = 15; if (!anim.Enabled) anim.Start();
      Frame();
    }
    void Frame() {
      if (!Visible) { anim.Stop(); return; }
      float step = 0.075f;
      shown = target > shown ? Math.Min(target, shown + step) : Math.Max(target, shown - step * 1.4f);
      if (shown <= 0 && target <= 0) { anim.Stop(); Hide(); return; }
      bool moving = shown != target;
      PaintCard();
      moving |= Math.Abs(curW - tW) > 0.4f || Math.Abs(curH - tH) > 0.4f;
      int want = moving || Live ? 15 : 40;
      if (anim.Interval != want) anim.Interval = want;
    }
    public void PaintCard() {
      if (!IsHandleCreated) return;
      Rectangle at;
      float e = 1 - (float)Math.Pow(1 - shown, 3);
      using (Bitmap b = Render(Lk, out at)) Ui.Blit(Handle, b, at.X, at.Y, (byte)Math.Max(0, Math.Min(255, (int)(e * 255))));
    }

    // fonts and the laid-out text, made again only when something changed
    float fs = -1; Font fT, fChip, fHeard, fKey, fHint;
    string layKey = ""; string lHeard = "", lTitle = ""; float hh, rowW, tW, tH; bool lOpen;
    void Fonts(float s) {
      if (fs == s) return;
      foreach (Font f in new[] { fT, fChip, fHeard, fKey, fHint }) if (f != null) f.Dispose();
      fs = s; fT = Ui.Face(13f * s, true); fChip = Ui.Face(11f * s, true); fHeard = Ui.Face(13.5f * s, false);
      fKey = Ui.Face(10.5f * s, true); fHint = Ui.Face(12.5f * s, false); layKey = "";
    }
    static string Fit(Graphics g, string t, Font f, float w, int lines) { // the end of a long text, cut at a word, in `lines` lines
      t = (t ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
      float max = f.GetHeight(g) * lines + 2; bool cut = false;
      for (int i = 0; i < 80 && t.Length > 0 && Ui.TextH(g, (cut ? "…" : "") + t, f, w) > max; i++) {
        int sp = t.IndexOf(' ', Math.Min(t.Length - 1, Math.Max(1, t.Length / 8)));
        t = sp > 0 ? t.Substring(sp + 1) : t.Substring(Math.Min(t.Length, 12)); cut = true;
      }
      return (cut ? "…" : "") + t;
    }
    string Title { get { return Control ? Island.Title : State == "connecting" ? "Kite is starting" : State == "thinking" ? "Kite is thinking" : State == "speaking" ? "Kite is talking" : "Kite is listening"; } }
    const float OpenW = 470;
    void Arrange(Graphics g, Look lk, float s) {
      bool open = Opened && (openWhat == 2 || Heard.Length > 0);
      string title = Title, key = s + "|" + Heard + "|" + title + "|" + Control + "|" + open + "|" + openWhat + "|" + Mode + "|" + Voice;
      if (key == layKey) return; layKey = key; lTitle = title; lOpen = open;
      rowW = Island.Width(g, title, Control, fT, fKey, fHint, lk, s);
      float w = Math.Max(rowW, OpenW * s), inner = w - Island.Pad * s * 2 - 2 * s;
      lHeard = Heard.Length > 0 ? Fit(g, "“" + Heard + "”", fHeard, inner, 2) : lHeard; // kept while it closes
      hh = lHeard.Length > 0 ? Ui.TextH(g, lHeard, fHeard, inner) : 0;
      float h = Island.H * s;
      if (open) h += openWhat == 1 ? 2 * s + hh + 14 * s : 2 * s + 22 * s + 14 * s;
      tW = open ? w : rowW; tH = h;
    }

    public Bitmap Render(Look look, out Rectangle at) {
      Look lk = look.Night();
      Rectangle wa = Screen.PrimaryScreen.WorkingArea;
      float s = Ui.Scale(new Point(wa.X + wa.Width / 2, wa.Y + 10));
      Fonts(s); Watch();
      using (Bitmap t1 = new Bitmap(1, 1)) using (Graphics mg = Graphics.FromImage(t1)) { mg.TextRenderingHint = TextRenderingHint.AntiAliasGridFit; Arrange(mg, lk, s); }
      if (curW < 0) { curW = tW; curH = tH; } else { curW += (tW - curW) * 0.2f; curH += (tH - curH) * 0.2f; if (Math.Abs(tW - curW) < 0.4f) curW = tW; if (Math.Abs(tH - curH) < 0.4f) curH = tH; }
      float m = 20 * s, e = 1 - (float)Math.Pow(1 - shown, 3), slide = (1 - e) * -10 * s, grow = 0.72f + 0.28f * e;
      float time = (float)clock.Elapsed.TotalSeconds, rowH = Island.H * s;
      int bw = (int)Math.Ceiling(Math.Max(Math.Max(curW, tW), OpenW * s) + m * 2), bh = (int)Math.Ceiling(Math.Max(curH, tH) + m * 2);
      Bitmap b = new Bitmap(bw, bh, PixelFormat.Format32bppArgb);
      using (Graphics g = Graphics.FromImage(b)) {
        g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit; g.PixelOffsetMode = PixelOffsetMode.HighQuality; g.Clear(Color.Transparent);
        float w = curW * grow, h = Math.Max(rowH * grow, curH * (0.85f + 0.15f * e));
        RectangleF r = new RectangleF((bw - w) / 2, m + slide, w, h); float rad = Math.Min(h / 2, 24 * s);
        Island.Body(g, r, rad, s, e);
        using (GraphicsPath p = Ui.Round(r, rad)) {
          g.SetClip(p);
          float x = (bw - curW) / 2 + Island.Pad * s, cy = r.Y + rowH / 2, right = (bw + curW) / 2 - Island.Pad * s;
          // the row: the kite floats, and flutters while Kite works
          bool live = Live; float sp = live ? 5.5f : 1.6f, amp = live ? 9f : 5f;
          Island.Row(g, x, cy, lTitle, Control, fT, fKey, fHint, lk, s, (float)Math.Sin(time * sp) * amp, time * (live ? 9 : 3.5f), (float)Math.Sin(time * sp * 0.7) * 1.2f * s);
          // what it is doing, at the right end: bouncing dots while it thinks or works, little bars while it speaks, one calm dot
          Activity(g, right - 16 * s, cy, s, lk, time, State == "speaking" && Voice ? 2 : live ? 1 : 0);
          // opened up: what you said, or the mode and the keys
          float y = r.Y + rowH + 2 * s, open = Math.Max(0, Math.Min(1, (curH - rowH) / (14 * s)));
          if (open > 0.02f) {
            int al = (int)(open * 255);
            if (openWhat == 1 && lHeard.Length > 0) Ui.Text(g, lHeard, fHeard, Color.FromArgb(al, lk.Ink2), x, y, right - x, true);
            else if (openWhat == 2) {
              float ry = y + 11 * s, kx = x, kh = 19 * s, lh = fHint.GetHeight(g);
              kx += Chip(g, Mode == "work" ? "Work" : "Fast", fChip, kx, ry, s, lk, true, Mode == "work" ? 2 : 1) + 6 * s;
              kx += Chip(g, Voice ? "Voice" : "Text", fChip, kx, ry, s, lk, false, 0) + 14 * s;
              using (Brush hb = new SolidBrush(Color.FromArgb(al, lk.Dim))) {
                kx += Ui.Key(g, "Ctrl Alt", fKey, kx, ry - kh / 2, kh, lk, s, true) + 4 * s; g.DrawString("+", fHint, hb, kx, ry - lh / 2, StringFormat.GenericTypographic); kx += Ui.TextW(g, "+", fHint) + 4 * s;
                kx += Ui.Key(g, "Space", fKey, kx, ry - kh / 2, kh, lk, s, true) + 5 * s; g.DrawString("off", fHint, hb, kx, ry - lh / 2, StringFormat.GenericTypographic); kx += Ui.TextW(g, "off", fHint) + 9 * s;
                kx += Ui.Key(g, "M", fKey, kx, ry - kh / 2, kh, lk, s, true) + 5 * s; g.DrawString("mode", fHint, hb, kx, ry - lh / 2, StringFormat.GenericTypographic); kx += Ui.TextW(g, "mode", fHint) + 9 * s;
                kx += Ui.Key(g, "V", fKey, kx, ry - kh / 2, kh, lk, s, true) + 5 * s; g.DrawString("voice", fHint, hb, kx, ry - lh / 2, StringFormat.GenericTypographic);
              }
            }
          }
          g.ResetClip();
        }
        Island.Edge(g, r, rad, s);
      }
      at = new Rectangle(wa.X + (wa.Width - bw) / 2, Island.Top(wa, s) - (int)m, bw, bh);
      return b;
    }
    // a little kite: a diamond in the colour's gradient with its cross, tilted by `tilt` degrees, and a waving tail with two bows
    public static void Kite(Graphics g, float x, float y, float h, float tilt, float wave, Look lk, float s) {
      float w = h * 0.78f, cx = x + w / 2, top = y, mid = y + h * 0.36f, bot = y + h;
      GraphicsState gs = g.Save();
      g.TranslateTransform(cx, mid); g.RotateTransform(tilt); g.TranslateTransform(-cx, -mid);
      // the tail first, behind the kite
      PointF[] tail = new PointF[9];
      for (int i = 0; i < tail.Length; i++) { float k = i / (float)(tail.Length - 1); tail[i] = new PointF(cx + (float)Math.Sin(wave - k * 4.2f) * 3.2f * s * k + k * 3 * s, bot + k * 11 * s); }
      using (Pen tp = new Pen(Color.FromArgb(170, lk.Hi), 1.4f * s)) { tp.StartCap = LineCap.Round; tp.EndCap = LineCap.Round; g.DrawCurve(tp, tail, 0.5f); }
      foreach (int i in new[] { 3, 7 }) { PointF q = tail[i]; using (Brush bb = new SolidBrush(lk.Two)) { g.FillPolygon(bb, new[] { new PointF(q.X - 3 * s, q.Y - 2 * s), q, new PointF(q.X - 3 * s, q.Y + 2 * s) }); g.FillPolygon(bb, new[] { new PointF(q.X + 3 * s, q.Y - 2 * s), q, new PointF(q.X + 3 * s, q.Y + 2 * s) }); } }
      PointF[] d = { new PointF(cx, top), new PointF(x + w, mid), new PointF(cx, bot), new PointF(x, mid) };
      using (GraphicsPath kp = new GraphicsPath()) {
        kp.AddPolygon(d);
        using (LinearGradientBrush br = new LinearGradientBrush(new RectangleF(x, top, w, h), lk.Hi, lk.A, 60f)) g.FillPath(br, kp);
        using (Pen cr = new Pen(Color.FromArgb(lk.Light ? 150 : 120, lk.On), 1.1f * s)) { g.DrawLine(cr, cx, top + 1.5f * s, cx, bot - 1.5f * s); g.DrawLine(cr, x + 1.5f * s, mid, x + w - 1.5f * s, mid); }
        using (Brush hl = new SolidBrush(Color.FromArgb(70, Color.White))) g.FillPolygon(hl, new[] { d[0], d[3], new PointF(cx, mid) }); // a little shine
      }
      g.Restore(gs);
    }
    // 1: three dots that bounce one after the other; 2: three bars like a voice; 0: one calm dot
    static void Activity(Graphics g, float x, float cy, float s, Look lk, float time, int kind) {
      using (Brush b = new SolidBrush(lk.A)) {
        if (kind == 0) { using (Brush halo = new SolidBrush(Color.FromArgb(46, lk.A))) g.FillEllipse(halo, x + 3 * s, cy - 6 * s, 12 * s, 12 * s); g.FillEllipse(b, x + 6 * s, cy - 3 * s, 6 * s, 6 * s); return; }
        for (int i = 0; i < 3; i++) {
          float ph = time * (kind == 2 ? 9 : 6) - i * 0.9f, v = (float)(0.5 + 0.5 * Math.Sin(ph));
          if (kind == 1) { float dd = 4.2f * s; g.FillEllipse(b, x + i * 6 * s, cy - dd / 2 - v * 3.5f * s, dd, dd); }
          else { float bh2 = (3 + v * 9) * s; using (GraphicsPath bp = Ui.Round(new RectangleF(x + i * 5.5f * s, cy - bh2 / 2, 3.2f * s, bh2), 1.6f * s)) g.FillPath(b, bp); }
        }
      }
    }
    // a soft pill; icon 1 = a little lightning (Fast), 2 = a little check (Work)
    static float Chip(Graphics g, string t, Font f, float x, float cy, float s, Look lk, bool main, int icon) {
      float iw = icon > 0 ? 11 * s : 0, w = Ui.TextW(g, t, f) + 18 * s + iw, h = 21 * s; RectangleF r = new RectangleF(x, cy - h / 2, w, h);
      using (GraphicsPath p = Ui.Round(r, h / 2)) {
        using (Brush b = new SolidBrush(main ? Color.FromArgb(lk.Light ? 30 : 40, lk.A) : lk.Fill2)) g.FillPath(b, p);
        using (Pen e = new Pen(main ? Color.FromArgb(70, lk.A) : lk.Line, 1f * s)) g.DrawPath(e, p);
      }
      Color ink = main ? (lk.Light ? lk.A : lk.Hi) : lk.Ink2;
      float ix = r.X + 9 * s;
      if (icon == 1) using (Brush ib = new SolidBrush(ink)) g.FillPolygon(ib, new[] { new PointF(ix + 5 * s, cy - 5.5f * s), new PointF(ix + 1 * s, cy + 0.8f * s), new PointF(ix + 4 * s, cy + 0.8f * s), new PointF(ix + 3 * s, cy + 5.5f * s), new PointF(ix + 7.5f * s, cy - 1.2f * s), new PointF(ix + 4.4f * s, cy - 1.2f * s) });
      if (icon == 2) using (Pen ip = new Pen(ink, 1.6f * s)) { ip.StartCap = LineCap.Round; ip.EndCap = LineCap.Round; ip.LineJoin = LineJoin.Round; g.DrawLines(ip, new[] { new PointF(ix + 0.5f * s, cy), new PointF(ix + 3 * s, cy + 2.6f * s), new PointF(ix + 7.5f * s, cy - 3 * s) }); }
      using (StringFormat sf = new StringFormat(StringFormat.GenericTypographic) { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
      using (Brush b = new SolidBrush(ink)) g.DrawString(t, f, b, new RectangleF(r.X + iw, r.Y - 0.5f * s, r.Width - iw, r.Height), sf);
      return w;
    }
    // for the preview: as if it had been on screen for a while
    public void Settle() { shown = 1; target = 1; curW = -1; curH = -1; seenHeard = Heard; seenMode = Mode + Voice; openUntil = -1; layKey = ""; }
    public void Peek(int what) { Open(what, 600); curW = -1; curH = -1; } // opened up, for the preview
  }

  // one Claude session's line to the host (the pipe, or stdin/stdout)
  class Conn {
    public readonly string Key; readonly Stream st; readonly object l = new object();
    public Conn(Stream st, string key) { this.st = st; Key = key; }
    public void Send(string line) {
      byte[] b = new UTF8Encoding(false).GetBytes(line + "\n");
      lock (l) { try { st.Write(b, 0, b.Length); st.Flush(); } catch { } }
    }
  }

  public static class Program {
    [STAThread] public static void Main(string[] a) { Host.Run(a.Length >= 2 && a[0] == "--pipe" ? a[1] : null); }
  }

  public static class Host {
    static Form ui; static Bar bar; static Look look = Look.From(null);
    static readonly object stateLock = new object(), actLock = new object(), askLock = new object(), connLock = new object();
    static readonly List<Conn> conns = new List<Conn>();
    static volatile bool granted, busy, userMoved, userClicked, userKeyed;
    static volatile int guard, gen; // guard: 1 = a pointer action is running, 2 = typing or keys
    static volatile string owner = "", ownerWho = "", lastWhy = "";
    static volatile bool clickInjected = true, keyInjected = true;
    static volatile int expX = int.MinValue, expY = int.MinValue; // where Claude last put the pointer (to tell your moves from its own)
    static int urx = int.MinValue, ury; static double uDist;
    static long escOursUntil, lastConn = DateTime.UtcNow.Ticks;
    static W.HookProc mouseHook, keyHook; // kept alive
    static readonly Random rnd = new Random();
    static float phase; static bool wasBusy;
    static Mutex single;
    // Kite: fast = no hand-like pauses (games, quick work); the card; its hotkeys (Ctrl + left Alt + Space / M / V, not AltGr)
    static volatile bool fast, hotkeys, ghost; // ghost: Kite's own pointer does the moving (KiteCursor), the real one only jumps in to click
    static KiteCursor kc;
    static PilotCard pilot; static bool pilotOn; static Look pilotLook = Look.From(null);
    // a pause: like a hand normally, a short fixed one in fast mode (long enough for a game to see a key press)
    static int D(int a, int b) { return fast ? Math.Max(8, a / 3) : rnd.Next(a, b); }

    public static bool RealClick() { return !clickInjected; }
    public static bool RealKey() { return !keyInjected; }
    static JavaScriptSerializer J() { return new JavaScriptSerializer { MaxJsonLength = int.MaxValue }; }

    public static void Run(string pipe) {
      if (string.IsNullOrEmpty(pipe)) pipe = null; // PowerShell passes $null as ""
      if (pipe != null) { bool mine; single = new Mutex(true, "Local\\" + pipe, out mine); if (!mine) return; } // one host per pipe
      try { if (!W.SetProcessDpiAwarenessContext(new IntPtr(-4))) W.SetProcessDPIAware(); } catch { try { W.SetProcessDPIAware(); } catch { } } // per-monitor: real pixels everywhere
      try { Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException); } catch { }
      Application.ThreadException += delegate { };
      Application.EnableVisualStyles();
      ui = new Form { ShowInTaskbar = false, FormBorderStyle = FormBorderStyle.None, Size = new Size(1, 1), Opacity = 0, StartPosition = FormStartPosition.Manual, Location = new Point(-30000, -30000) };
      ui.Load += delegate {
        bar = new Bar(); IntPtr bh = bar.Handle;
        try { W.SetWindowDisplayAffinity(bh, 0x11); } catch { } // not in screenshots (Windows 10 2004+)
        Thread hooks = new Thread(Hooks) { IsBackground = true }; hooks.SetApartmentState(ApartmentState.STA); hooks.Start();
        if (pipe == null) { Thread rd = new Thread(delegate() { Serve(Console.OpenStandardInput(), Console.OpenStandardOutput(), "stdio"); Environment.Exit(0); }) { IsBackground = true }; rd.Start(); }
        else { Thread ls = new Thread(delegate() { Listen(pipe); }) { IsBackground = true }; ls.Start(); }
        System.Windows.Forms.Timer tick = new System.Windows.Forms.Timer { Interval = 40 };
        tick.Tick += delegate { Tick(); };
        tick.Start();
        if (pipe != null) {
          System.Windows.Forms.Timer life = new System.Windows.Forms.Timer { Interval = 30000 };
          life.Tick += delegate { int n; lock (connLock) n = conns.Count; if (n == 0 && !granted && DateTime.UtcNow.Ticks - Interlocked.Read(ref lastConn) > 10L * 60 * 10000000) Environment.Exit(0); };
          life.Start();
        }
      };
      Application.Run(ui);
      GC.KeepAlive(single);
    }

    // Esc, also when the keyboard hook misses it (Windows drops a hook that was slow once); Claude's own Esc does not count.
    // And the bar's pulse while Claude acts.
    static void Tick() {
      try {
        if (granted && (W.GetAsyncKeyState(0x1B) & 0x8000) != 0 && DateTime.UtcNow.Ticks > Interlocked.Read(ref escOursUntil)) End("esc");
        if (granted && bar != null && bar.Visible) {
          if (busy) { phase = (phase + 0.04f) % 1f; bar.DrawBar(look, phase); wasBusy = true; }
          else if (wasBusy) { wasBusy = false; bar.DrawBar(look, -1); }
        }
        if (pilot != null && pilot.Visible && (pilot.Control != granted || pilot.Busy != busy)) { pilot.Control = granted; pilot.Busy = busy; pilot.Kick(); } // the card animates itself
      } catch { }
    }

    // the Kite card: shown, hidden, or new text; needs no yes (it only shows what lib/pilot.js sends)
    static void PilotOp(Dictionary<string, object> m) {
      object v;
      if (m.TryGetValue("hotkeys", out v) && v != null) hotkeys = Convert.ToBoolean(v);
      if (m.TryGetValue("look", out v) && v is Dictionary<string, object>) pilotLook = Look.From((Dictionary<string, object>)v);
      bool hasShow = m.TryGetValue("show", out v) && v != null, show = hasShow && Convert.ToBoolean(v);
      string state = m.ContainsKey("state") ? S(m, "state") : null, mode = m.ContainsKey("mode") ? S(m, "mode") : null;
      string heard = m.ContainsKey("heard") ? S(m, "heard") : null, said = m.ContainsKey("said") ? S(m, "said") : null, step = m.ContainsKey("step") ? S(m, "step") : null;
      bool hasVoice = m.TryGetValue("voice", out v) && v != null, voice = hasVoice && Convert.ToBoolean(v);
      UI(delegate {
        try {
          if (pilot == null) { pilot = new PilotCard(); IntPtr h = pilot.Handle; try { W.SetWindowDisplayAffinity(h, 0x11); } catch { } }
          if (state != null) pilot.State = state; if (mode != null) pilot.Mode = mode; if (heard != null) pilot.Heard = heard;
          if (step != null) pilot.Step = step; if (hasVoice) pilot.Voice = voice;
          if (kc == null) { kc = new KiteCursor(); IntPtr kh = kc.Handle; try { W.SetWindowDisplayAffinity(kh, 0x11); } catch { } }
          kc.Lk = pilotLook; kc.Live = pilot.State != "listening";
          if (said != null) kc.Say(said); // the answer goes in the bubble at Kite's pointer, the card keeps what you said and the state
          pilot.Control = granted; pilot.Busy = busy;
          pilot.Lk = pilotLook;
          if (hasShow && show && !pilotOn) { pilotOn = true; pilot.SetShown(true); if (bar != null) bar.Hide(); W.POINT c0; W.GetCursorPos(out c0); kc.Appear(c0.X + 70, c0.Y + 40); }
          else if (hasShow && !show && pilotOn) { pilotOn = false; pilot.SetShown(false); kc.Say(""); kc.Disappear(); if (granted && bar != null) { bar.DrawBar(look, -1); bar.Show(); } }
          else if (pilot.Visible) pilot.Kick();
        } catch { }
      });
    }

    static void Listen(string name) {
      int fails = 0;
      while (true) {
        NamedPipeServerStream ps = null;
        try {
          ps = new NamedPipeServerStream(name, PipeDirection.InOut, NamedPipeServerStream.MaxAllowedServerInstances, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);
          ps.WaitForConnection(); fails = 0;
        } catch {
          if (ps != null) try { ps.Dispose(); } catch { }
          if (++fails > 40) { int n; lock (connLock) n = conns.Count; if (n == 0 && !granted) Environment.Exit(3); }
          Thread.Sleep(250); continue;
        }
        NamedPipeServerStream c = ps;
        Thread t = new Thread(delegate() { Serve(c, c, "pipe"); }) { IsBackground = true }; t.Start();
      }
    }

    static void Serve(Stream inp, Stream outp, string key) {
      Conn c = new Conn(outp, key);
      lock (connLock) conns.Add(c);
      try {
        StreamReader r = new StreamReader(inp, new UTF8Encoding(false));
        string line;
        while ((line = r.ReadLine()) != null) {
          if (line.Trim().Length == 0) continue;
          object id = null;
          try {
            Dictionary<string, object> m = J().Deserialize<Dictionary<string, object>>(line);
            if (m.ContainsKey("id")) id = m["id"];
            Dictionary<string, object> res = Do(m, c);
            res["id"] = id; res["ok"] = true; c.Send(J().Serialize(res));
          } catch (Exception e) {
            c.Send(J().Serialize(new Dictionary<string, object> { { "id", id }, { "ok", false }, { "error", e.Message } }));
          }
        }
      } catch { }
      finally {
        lock (connLock) conns.Remove(c);
        Interlocked.Exchange(ref lastConn, DateTime.UtcNow.Ticks);
        if (inp == outp) { try { inp.Dispose(); } catch { } }
      }
    }
    static void Broadcast(Dictionary<string, object> o) {
      string s = J().Serialize(o); List<Conn> l;
      lock (connLock) l = new List<Conn>(conns);
      foreach (Conn c in l) c.Send(s);
    }
    static void UI(MethodInvoker f) { try { if (ui != null && ui.IsHandleCreated) ui.BeginInvoke(f); } catch { } }

    static void Hooks() {
      try {
        IntPtr mod = W.GetModuleHandle(null);
        mouseHook = MouseHook; keyHook = KeyHook;
        W.SetWindowsHookEx(14, mouseHook, mod, 0); W.SetWindowsHookEx(13, keyHook, mod, 0);
        Application.Run();
      } catch { }
    }
    // only notes what happened (a hook must return fast, or Windows drops it)
    static IntPtr MouseHook(int code, IntPtr w, IntPtr l) {
      try {
        if (code >= 0) {
          W.MSLL m = (W.MSLL)Marshal.PtrToStructure(l, typeof(W.MSLL));
          bool inj = (m.Flags & 1) != 0; int msg = w.ToInt32();
          if (msg == 0x200) {
            if (!inj && guard == 1 && !(m.Pt.X == expX && m.Pt.Y == expY)) {
              if (urx != int.MinValue) uDist += Math.Sqrt((double)(m.Pt.X - urx) * (m.Pt.X - urx) + (double)(m.Pt.Y - ury) * (m.Pt.Y - ury));
              urx = m.Pt.X; ury = m.Pt.Y;
              if (uDist > 8) userMoved = true;
            }
          } else {
            clickInjected = inj;
            if (!inj && guard != 0 && (msg == 0x201 || msg == 0x204 || msg == 0x207 || msg == 0x20A || msg == 0x20E || msg == 0x20B)) userClicked = true;
          }
        }
      } catch { }
      return W.CallNextHookEx(IntPtr.Zero, code, w, l);
    }
    static IntPtr KeyHook(int code, IntPtr w, IntPtr l) {
      try {
        if (code >= 0) {
          W.KBDLL k = (W.KBDLL)Marshal.PtrToStructure(l, typeof(W.KBDLL));
          bool inj = (k.Flags & 0x10) != 0; int msg = w.ToInt32();
          keyInjected = inj;
          // Kite's keys: Ctrl + left Alt + Space (on/off), M (fast/work), V (voice/text). AltGr (right Alt) is left alone: on a German
          // keyboard AltGr+M is µ. Taken away from the app in front only while lib/pilot.js listens for them.
          if (!inj && hotkeys && (msg == 0x100 || msg == 0x104) && (k.Vk == 0x20 || k.Vk == 0x4D || k.Vk == 0x56)
              && (W.GetAsyncKeyState(0x11) & 0x8000) != 0 && (W.GetAsyncKeyState(0xA4) & 0x8000) != 0 && (W.GetAsyncKeyState(0xA5) & 0x8000) == 0) {
            string hk = k.Vk == 0x20 ? "pilot" : k.Vk == 0x4D ? "mode" : "voice";
            ThreadPool.QueueUserWorkItem(delegate { Broadcast(new Dictionary<string, object> { { "ev", "hotkey" }, { "k", hk } }); });
            return new IntPtr(1);
          }
          if (!inj && (msg == 0x100 || msg == 0x104)) {
            if (k.Vk == 0x1B) { if (granted) End("esc"); }
            else if (guard == 2) userKeyed = true;
          }
        }
      } catch { }
      return W.CallNextHookEx(IntPtr.Zero, code, w, l);
    }

    // the control goes back to you
    static void End(string why) {
      lock (stateLock) { if (!granted) return; granted = false; owner = ""; ownerWho = ""; lastWhy = why; gen++; }
      ThreadPool.QueueUserWorkItem(delegate {
        UI(delegate { if (bar != null) bar.Hide(); });
        Broadcast(new Dictionary<string, object> { { "ev", "stop" }, { "why", why } });
      });
    }

    static int I(Dictionary<string, object> m, string k, int d) { object v; if (!m.TryGetValue(k, out v) || v == null) return d; return Convert.ToInt32(Math.Round(Convert.ToDouble(v, System.Globalization.CultureInfo.InvariantCulture))); }
    static string S(Dictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) && v != null ? Convert.ToString(v) : ""; }

    static Dictionary<string, object> Do(Dictionary<string, object> m, Conn c) {
      string op = S(m, "op"), key = S(m, "key"); if (key.Length == 0) key = c.Key;
      Dictionary<string, object> res = new Dictionary<string, object>();
      if (op == "hello" || op == "info") { res["mine"] = granted && owner == key; res["why"] = lastWhy; res["held"] = granted; res["mons"] = MonList(); return res; }
      if (op == "ask") return AskOp(m, key);
      if (op == "release") { lock (stateLock) { if (granted && owner == key) End("released"); } res["granted"] = false; return res; }
      if (op == "pilot") { PilotOp(m); res["mine"] = granted && owner == key; res["held"] = granted; return res; }
      int g;
      lock (stateLock) {
        if (!granted || owner != key) throw new Exception("not granted:" + (granted ? "other" : lastWhy.Length > 0 ? lastWhy : "none"));
        g = gen;
      }
      lock (actLock) {
        busy = true; userMoved = false; userClicked = false; userKeyed = false; urx = int.MinValue; uDist = 0;
        object fv; fast = m.TryGetValue("fast", out fv) && fv is bool && (bool)fv;
        ghost = m.TryGetValue("ghost", out fv) && fv is bool && (bool)fv && kc != null;
        try {
          if (op == "screenshot") return Shot(m);
          if (op == "wait") {
            int ms = Math.Max(0, Math.Min(10000, I(m, "ms", 1000)));
            for (int t = 0; t < ms && granted && gen == g; t += 50) Thread.Sleep(50);
            return WithCursor(res);
          }
          W.timeBeginPeriod(1);
          if (ghost) Tell(op == "type" ? "typing" : op == "scroll" ? "scrolling" : op == "drag" ? "dragging" : op == "key" || op == "hold" ? KeyLabel(S(m, "keys")) : "");
          try {
            if (op == "move") { guard = 1; if (ghost) { GhostGlide(I(m, "x", 0), I(m, "y", 0), g); MoveTo(I(m, "x", 0), I(m, "y", 0)); } else { Glide(I(m, "x", 0), I(m, "y", 0), 1.0, g); Thread.Sleep(D(60, 110)); } } // a hover needs the real pointer there
            else if (op == "click") { guard = 1; if (ghost) GhostClick(I(m, "x", 0), I(m, "y", 0), S(m, "button"), Math.Max(1, Math.Min(3, I(m, "count", 1))), g); else ClickAt(I(m, "x", 0), I(m, "y", 0), S(m, "button"), Math.Max(1, Math.Min(3, I(m, "count", 1))), g); }
            else if (op == "drag") { guard = 1; if (ghost) GhostDrag(I(m, "x", 0), I(m, "y", 0), I(m, "x2", 0), I(m, "y2", 0), g); else DragTo(I(m, "x", 0), I(m, "y", 0), I(m, "x2", 0), I(m, "y2", 0), g); }
            else if (op == "scroll") {
              guard = 1;
              bool at = m.ContainsKey("x") && m.ContainsKey("y"); W.POINT mine = new W.POINT();
              if (at && ghost) { GhostGlide(I(m, "x", 0), I(m, "y", 0), g); W.GetCursorPos(out mine); MoveTo(I(m, "x", 0), I(m, "y", 0)); Thread.Sleep(15); }
              else if (at) { Glide(I(m, "x", 0), I(m, "y", 0), 1.0, g); Thread.Sleep(D(60, 110)); }
              int n = I(m, "amount", -3); uint hz = S(m, "dir") == "h" ? 0x1000u : 0x800u;
              try { for (int i = 0; i < Math.Abs(n); i++) { Check(g); Mouse(hz, unchecked((uint)(n > 0 ? 120 : -120))); Thread.Sleep(D(35, 75)); } }
              finally { if (at && ghost && !fast) GiveBack(mine); }
            } else if (op == "type") { guard = 2; res["typed"] = TypeText(S(m, "text"), g); }
            else if (op == "key") {
              guard = 2; int times = Math.Max(1, Math.Min(50, I(m, "repeat", 1)));
              for (int i = 0; i < times; i++) { Check(g); Combo(S(m, "keys")); if (i < times - 1) Thread.Sleep(D(60, 110)); }
            } else if (op == "hold") { guard = 2; HoldKeys(S(m, "keys"), Math.Max(10, Math.Min(10000, I(m, "ms", 300))), g); } // games: hold W for a second, Shift+D …
            else throw new Exception("unknown op " + op);
          } finally { guard = 0; W.timeEndPeriod(1); if (ghost) Tell(""); }
          return WithCursor(res);
        } finally { busy = false; }
      }
    }
    static Dictionary<string, object> WithCursor(Dictionary<string, object> res) { W.POINT c; W.GetCursorPos(out c); res["x"] = c.X; res["y"] = c.Y; return res; }
    static void Check(int g) {
      if (!granted || gen != g) throw new Exception("stopped by the user");
      if (userClicked) throw new Exception("user-clicked");
      if (guard == 1 && userMoved) throw new Exception("user-moved");
      if (guard == 2 && userKeyed) throw new Exception("user-keyed");
    }

    static Dictionary<string, object> AskOp(Dictionary<string, object> m, string key) {
      Dictionary<string, object> res = new Dictionary<string, object>();
      object lo; Look lk = Look.From(m.TryGetValue("look", out lo) ? lo as Dictionary<string, object> : null);
      lock (askLock) {
        lock (stateLock) { if (granted && owner == key) { res["granted"] = true; res["already"] = true; return res; } }
        string other = granted ? (ownerWho.Length > 0 ? ownerWho : "eine andere Claude-Sitzung") : "";
        string who = S(m, "who"); if (who.Length == 0) who = "Claude";
        string why = S(m, "why"), err = null;
        bool? ans = null; ManualResetEvent done = new ManualResetEvent(false); Ask a = null;
        UI(delegate {
          try { a = new Ask(who, why, other, lk); a.FormClosed += delegate { ans = a.Answer; done.Set(); }; clickInjected = true; keyInjected = true; a.Show(); }
          catch (Exception e) { err = e.Message; done.Set(); }
        });
        if (!done.WaitOne(TimeSpan.FromSeconds(Math.Max(10, I(m, "timeout", 120))))) {
          UI(delegate { if (a != null && !a.IsDisposed) a.Close(); }); done.WaitOne(3000);
          res["granted"] = false; res["timeout"] = true; return res;
        }
        if (err != null) throw new Exception("the question could not be shown: " + err);
        if (ans == true) {
          lock (stateLock) { granted = true; owner = key; ownerWho = who; lastWhy = ""; gen++; look = lk; }
          UI(delegate { try { if (pilotOn) { if (pilot != null) { pilot.Control = true; pilot.Kick(); } return; } bar.DrawBar(look, -1); bar.Show(); bar.DrawBar(look, -1); } catch { } }); // with Kite on, its card says it
        }
        res["granted"] = ans == true; return res;
      }
    }

    // the monitors: the main one first, then from left to right
    static Screen[] Mons() {
      List<Screen> l = new List<Screen>(Screen.AllScreens);
      l.Sort(delegate(Screen a, Screen b) { if (a.Primary != b.Primary) return a.Primary ? -1 : 1; if (a.Bounds.X != b.Bounds.X) return a.Bounds.X.CompareTo(b.Bounds.X); return a.Bounds.Y.CompareTo(b.Bounds.Y); });
      return l.ToArray();
    }
    static List<object> MonList() {
      List<object> l = new List<object>();
      foreach (Screen s in Mons()) l.Add(new Dictionary<string, object> { { "x", s.Bounds.X }, { "y", s.Bounds.Y }, { "w", s.Bounds.Width }, { "h", s.Bounds.Height }, { "primary", s.Primary } });
      return l;
    }
    // monitor: 0.. = that monitor (0 = main), -1 = all in one picture, -2 = the one with the pointer
    static Dictionary<string, object> Shot(Dictionary<string, object> m) {
      Screen[] ms = Mons(); W.POINT c; W.GetCursorPos(out c);
      int idx = I(m, "monitor", 0);
      if (idx == -2) { idx = 0; for (int i = 0; i < ms.Length; i++) if (ms[i].Bounds.Contains(c.X, c.Y)) idx = i; }
      if (idx != -1) idx = Math.Max(0, Math.Min(ms.Length - 1, idx));
      Rectangle r = idx == -1 ? SystemInformation.VirtualScreen : ms[idx].Bounds;
      int maxW = I(m, "maxw", 1280), maxH = I(m, "maxh", 800);
      int q = I(m, "jpeg", 0); // Kite: a JPEG of this quality, quicker to make and to send than a PNG
      double k = Math.Min(1.0, Math.Min((double)maxW / r.Width, (double)maxH / r.Height));
      int w = Math.Max(1, (int)Math.Round(r.Width * k, MidpointRounding.AwayFromZero)), h = Math.Max(1, (int)Math.Round(r.Height * k, MidpointRounding.AwayFromZero));
      using (Bitmap full = new Bitmap(r.Width, r.Height, PixelFormat.Format24bppRgb)) {
        using (Graphics g = Graphics.FromImage(full)) g.CopyFromScreen(r.X, r.Y, 0, 0, r.Size, CopyPixelOperation.SourceCopy);
        using (Bitmap small = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
          using (Graphics g = Graphics.FromImage(small)) { g.InterpolationMode = q > 0 ? InterpolationMode.HighQualityBilinear : InterpolationMode.HighQualityBicubic; g.PixelOffsetMode = PixelOffsetMode.HighQuality; g.DrawImage(full, 0, 0, w, h); }
          using (MemoryStream ms2 = new MemoryStream()) {
            if (q > 0) {
              ImageCodecInfo jc = null; foreach (ImageCodecInfo ci in ImageCodecInfo.GetImageEncoders()) if (ci.FormatID == ImageFormat.Jpeg.Guid) jc = ci;
              using (EncoderParameters ep = new EncoderParameters(1)) { ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Max(20, Math.Min(95, q))); small.Save(ms2, jc, ep); }
            } else small.Save(ms2, ImageFormat.Png);
            Dictionary<string, object> res = new Dictionary<string, object>();
            res["png"] = Convert.ToBase64String(ms2.ToArray()); res["mime"] = q > 0 ? "image/jpeg" : "image/png"; res["mon"] = idx;
            res["ox"] = r.X; res["oy"] = r.Y; res["w"] = r.Width; res["h"] = r.Height; res["sw"] = w; res["sh"] = h; res["cx"] = c.X; res["cy"] = c.Y;
            res["mons"] = MonList();
            return res;
          }
        }
      }
    }

    // ── the hand ──
    // The pointer travels a slight curve (a Bezier bent to one side) with a minimum-jerk speed profile: it speeds up and slows down
    // like a hand, a longer way takes longer (Fitts), and each move is a real mouse movement apps see.
    public static List<Point> MovePath(int sx, int sy, int x, int y, double slow, Random rr, out double ms) {
      List<Point> pts = new List<Point>();
      double dx = x - sx, dy = y - sy, d = Math.Sqrt(dx * dx + dy * dy);
      ms = 0;
      if (d < 3) { pts.Add(new Point(x, y)); return pts; }
      ms = (110 + 85 * Math.Log(1 + d / 12, 2)) * slow * (0.92 + rr.NextDouble() * 0.16);
      double nx = -dy / d, ny = dx / d, bend = Math.Min(70, d * 0.07) * (0.35 + rr.NextDouble() * 0.65) * (rr.Next(2) == 0 ? -1 : 1);
      double ax = sx + dx * 0.3 + nx * bend, ay = sy + dy * 0.3 + ny * bend, bx = sx + dx * 0.72 + nx * bend * 0.55, by = sy + dy * 0.72 + ny * bend * 0.55;
      int steps = Math.Max(2, (int)(ms / 7));
      for (int i = 1; i <= steps; i++) {
        double t = (double)i / steps, e = t * t * t * (10 - 15 * t + 6 * t * t), u = 1 - e;
        int px = (int)Math.Round(u * u * u * sx + 3 * u * u * e * ax + 3 * u * e * e * bx + e * e * e * x);
        int py = (int)Math.Round(u * u * u * sy + 3 * u * u * e * ay + 3 * u * e * e * by + e * e * e * y);
        if (pts.Count == 0 || pts[pts.Count - 1].X != px || pts[pts.Count - 1].Y != py) pts.Add(new Point(px, py));
      }
      if (pts[pts.Count - 1].X != x || pts[pts.Count - 1].Y != y) pts.Add(new Point(x, y));
      return pts;
    }
    static void Glide(int x, int y, double slow, int g) {
      Check(g);
      if (fast) slow *= 0.16; // still a visible swipe, about a tenth of a second across the screen
      W.POINT c; W.GetCursorPos(out c);
      double ms; List<Point> pts = MovePath(c.X, c.Y, x, y, slow, rnd, out ms);
      Stopwatch sw = Stopwatch.StartNew();
      for (int i = 0; i < pts.Count; i++) {
        MoveTo(pts[i].X, pts[i].Y);
        if (i < pts.Count - 1) {
          double due = ms * (i + 1) / pts.Count, now = sw.Elapsed.TotalMilliseconds;
          if (due > now) Thread.Sleep((int)Math.Min(20, due - now));
          Check(g);
        }
      }
      W.POINT f; W.GetCursorPos(out f);
      if (f.X != x || f.Y != y) { expX = x; expY = y; W.SetCursorPos(x, y); }
    }
    static void MoveTo(int x, int y) {
      Rectangle v = SystemInformation.VirtualScreen;
      int ax = (int)Math.Max(0, Math.Min(65535, (x - v.X + 0.5) * 65536.0 / v.Width)), ay = (int)Math.Max(0, Math.Min(65535, (y - v.Y + 0.5) * 65536.0 / v.Height));
      expX = x; expY = y;
      W.INPUT[] a = { new W.INPUT { Type = 0, U = new W.UNION { Mi = new W.MOUSEINPUT { Dx = ax, Dy = ay, Flags = 0x0001 | 0x8000 | 0x4000 } } } }; // move, absolute, whole desktop
      W.SendInput(1, a, Marshal.SizeOf(typeof(W.INPUT)));
    }
    static void ClickAt(int x, int y, string button, int n, int g) {
      Glide(x, y, 1.0, g);
      Thread.Sleep(D(70, 140)); Check(g);
      uint down = button == "right" ? 0x8u : button == "middle" ? 0x20u : 0x2u, up = down * 2;
      for (int i = 0; i < n; i++) {
        if (i > 0) { Thread.Sleep(fast ? 40 : rnd.Next(70, 110)); if (!granted || gen != g) break; } // a double click stays one
        Mouse(down, 0); Thread.Sleep(D(45, 85)); Mouse(up, 0); // never leaves a button pressed
      }
    }
    static void DragTo(int x, int y, int x2, int y2, int g) {
      Glide(x, y, 1.0, g);
      Thread.Sleep(D(90, 150)); Check(g);
      Mouse(0x2, 0);
      try { Thread.Sleep(D(130, 190)); Glide(x2, y2, 1.35, g); Thread.Sleep(D(160, 240)); }
      finally { Mouse(0x4, 0); }
    }
    // ── Kite's pointer: it travels there in small steps; the real pointer only jumps in for the click and (in Work mode) goes back to
    // where you had it. In Fast mode it stays with Kite, so games that read the pointer see it where Kite clicked. ──
    static void GhostGlide(int x, int y, int g) {
      Check(g);
      Point from = kc.Pos; double d = Math.Sqrt((double)(x - from.X) * (x - from.X) + (double)(y - from.Y) * (y - from.Y));
      // like a hand (Fitts): far moves take longer, but not in proportion; a little different each time
      int ms = d < 3 ? 0 : (int)((fast ? 90 : 170) + (fast ? 42 : 88) * Math.Log(1 + d / 18, 2) * (0.9 + rnd.NextDouble() * 0.2));
      UI(delegate { if (kc != null) kc.Travel(x, y, Math.Max(1, ms)); });
      Stopwatch sw = Stopwatch.StartNew();
      while (sw.ElapsedMilliseconds < ms + 25) { Check(g); Thread.Sleep(10); }
    }
    // what Kite does, on its pointer's tag ("" = back to "Kite" a moment later)
    static void Tell(string t) { UI(delegate { if (kc != null) kc.Doing(t); }); }
    static string KeyLabel(string keys) { // "ctrl+s" -> "Ctrl+S", "enter" -> "Enter"
      string[] p = (keys ?? "").Split(new[] { '+', ' ' }, StringSplitOptions.RemoveEmptyEntries);
      for (int i = 0; i < p.Length; i++) p[i] = p[i].Length <= 1 ? p[i].ToUpperInvariant() : char.ToUpperInvariant(p[i][0]) + p[i].Substring(1).ToLowerInvariant();
      string t = string.Join("+", p); return t.Length > 18 ? t.Substring(0, 17) + "…" : t;
    }
    static void GiveBack(W.POINT p) { Thread.Sleep(fast ? 30 : 60); MoveTo(p.X, p.Y); } // after the app has read the click
    static void GhostClick(int x, int y, string button, int n, int g) {
      GhostGlide(x, y, g);
      Thread.Sleep(D(40, 80)); Check(g);
      W.POINT mine; W.GetCursorPos(out mine);
      uint down = button == "right" ? 0x8u : button == "middle" ? 0x20u : 0x2u, up = down * 2;
      MoveTo(x, y); Thread.Sleep(fast ? 8 : 20);
      try {
        for (int i = 0; i < n; i++) {
          if (i > 0) { Thread.Sleep(fast ? 40 : rnd.Next(70, 110)); if (!granted) break; }
          UI(delegate { if (kc != null) kc.Pulse(); }); // a ring for every click
          Mouse(down, 0); Thread.Sleep(D(45, 85)); Mouse(up, 0); // never leaves a button pressed
        }
      } finally { if (!fast) GiveBack(mine); }
    }
    static void GhostDrag(int x, int y, int x2, int y2, int g) {
      GhostGlide(x, y, g);
      Thread.Sleep(D(60, 110)); Check(g);
      W.POINT mine; W.GetCursorPos(out mine);
      MoveTo(x, y); Thread.Sleep(15);
      Mouse(0x2, 0);
      try {
        Thread.Sleep(D(90, 150));
        int ms = fast ? 160 : 380, steps = Math.Max(4, ms / 16); // the real pointer has to travel for the app to see a drag; Kite's follows it
        for (int i = 1; i <= steps; i++) {
          Check(g);
          double k = (double)i / steps, e = k * k * (3 - 2 * k);
          int px = (int)Math.Round(x + (x2 - x) * e), py = (int)Math.Round(y + (y2 - y) * e);
          MoveTo(px, py); UI(delegate { if (kc != null) kc.Jump(px, py); });
          Thread.Sleep(16);
        }
        Thread.Sleep(D(120, 200));
      } finally { Mouse(0x4, 0); if (!fast) GiveBack(mine); }
    }
    // holds keys down together for ms, then lets go in reverse; never leaves one pressed (also when you stop it)
    static void HoldKeys(string keys, int ms, int g) {
      List<ushort> vks = ParseKeys(keys);
      if (vks.Contains(0x1B)) Interlocked.Exchange(ref escOursUntil, DateTime.UtcNow.Ticks + (ms + 4000) * 10000L);
      List<ushort> down = new List<ushort>();
      try {
        foreach (ushort v in vks) { Send1(KeyIn(v, false)); down.Add(v); }
        Stopwatch sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < ms) { Check(g); Thread.Sleep((int)Math.Max(1, Math.Min(15, ms - sw.ElapsedMilliseconds))); }
      } finally {
        for (int i = down.Count - 1; i >= 0; i--) Send1(KeyIn(down[i], true));
      }
    }
    static int TypeText(string t, int g) {
      int n = 0, total = t.Replace("\r", "").Length;
      foreach (char ch in t) {
        if (ch == '\r') continue;
        if (!char.IsLowSurrogate(ch)) { try { Check(g); } catch (Exception e) { throw new Exception(e.Message + " after " + n + " of " + total + " characters"); } }
        if (ch == '\n') Key(0x0D); else if (ch == '\t') Key(0x09); else Unicode(ch);
        n++;
        if (!char.IsHighSurrogate(ch)) Thread.Sleep(fast ? 2 : ch == ' ' ? rnd.Next(30, 70) : rnd.Next(14, 38));
      }
      return n;
    }

    static void Mouse(uint flags, uint data) {
      W.INPUT[] a = { new W.INPUT { Type = 0, U = new W.UNION { Mi = new W.MOUSEINPUT { Flags = flags, Data = data } } } };
      W.SendInput(1, a, Marshal.SizeOf(typeof(W.INPUT)));
    }
    static readonly HashSet<ushort> Extended = new HashSet<ushort> { 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0x5D, 0xA3, 0xA5, 0x6F, 0x90, 0x2C };
    static W.INPUT KeyIn(ushort vk, bool up) {
      uint f = (up ? 0x2u : 0u) | (Extended.Contains(vk) ? 0x1u : 0u);
      return new W.INPUT { Type = 1, U = new W.UNION { Ki = new W.KEYBDINPUT { Vk = vk, Flags = f } } };
    }
    static void Send1(W.INPUT i) { W.SendInput(1, new[] { i }, Marshal.SizeOf(typeof(W.INPUT))); }
    static void Key(ushort vk) { Send1(KeyIn(vk, false)); Thread.Sleep(fast ? 4 : rnd.Next(20, 40)); Send1(KeyIn(vk, true)); }
    static void Unicode(char ch) {
      W.INPUT d = new W.INPUT { Type = 1, U = new W.UNION { Ki = new W.KEYBDINPUT { Scan = ch, Flags = 0x4 } } };
      W.INPUT u = new W.INPUT { Type = 1, U = new W.UNION { Ki = new W.KEYBDINPUT { Scan = ch, Flags = 0x4 | 0x2 } } };
      W.SendInput(2, new[] { d, u }, Marshal.SizeOf(typeof(W.INPUT)));
    }
    static readonly Dictionary<string, ushort> Names = new Dictionary<string, ushort> {
      { "ctrl", 0x11 }, { "control", 0x11 }, { "strg", 0x11 }, { "shift", 0x10 }, { "alt", 0x12 }, { "altgr", 0xA5 }, { "win", 0x5B }, { "windows", 0x5B }, { "super", 0x5B }, { "cmd", 0x5B }, { "meta", 0x5B },
      { "enter", 0x0D }, { "return", 0x0D }, { "tab", 0x09 }, { "esc", 0x1B }, { "escape", 0x1B }, { "space", 0x20 }, { "backspace", 0x08 }, { "delete", 0x2E }, { "del", 0x2E }, { "entf", 0x2E },
      { "insert", 0x2D }, { "home", 0x24 }, { "end", 0x23 }, { "pageup", 0x21 }, { "pagedown", 0x22 }, { "up", 0x26 }, { "down", 0x28 }, { "left", 0x25 }, { "right", 0x27 },
      { "capslock", 0x14 }, { "printscreen", 0x2C }, { "menu", 0x5D }, { "apps", 0x5D }, { "volumeup", 0xAF }, { "volumedown", 0xAE }, { "volumemute", 0xAD }, { "playpause", 0xB3 }, { "nexttrack", 0xB0 }, { "prevtrack", 0xB1 },
      { "plus", 0xBB }, { "minus", 0xBD },
    };
    static List<ushort> ParseKeys(string keys) {
      List<ushort> vks = new List<ushort>();
      foreach (string raw in keys.Split('+')) {
        string k = raw.Trim().ToLowerInvariant(); if (k.Length == 0) continue;
        ushort vk;
        if (Names.TryGetValue(k, out vk)) { vks.Add(vk); continue; }
        if (k.Length >= 2 && k.Length <= 3 && k[0] == 'f') { int n; if (int.TryParse(k.Substring(1), out n) && n >= 1 && n <= 24) { vks.Add((ushort)(0x6F + n)); continue; } }
        if (k.Length == 1) {
          char c = k[0];
          if (c >= 'a' && c <= 'z') { vks.Add((ushort)char.ToUpperInvariant(c)); continue; }
          if (c >= '0' && c <= '9') { vks.Add((ushort)c); continue; }
          short s = W.VkKeyScanW(c); if (s != -1) { vks.Add((ushort)(s & 0xFF)); continue; }
        }
        throw new Exception("unknown key: " + raw.Trim());
      }
      if (vks.Count == 0) throw new Exception("no keys");
      return vks;
    }
    // presses the keys one after the other, holds them a moment, lets go in reverse; never leaves one pressed
    static void Combo(string keys) {
      List<ushort> vks = ParseKeys(keys);
      bool esc = vks.Contains(0x1B);
      if (esc) Interlocked.Exchange(ref escOursUntil, DateTime.UtcNow.Ticks + 8000000); // Claude's own Esc does not end the control
      List<ushort> down = new List<ushort>();
      try {
        foreach (ushort v in vks) { Send1(KeyIn(v, false)); down.Add(v); Thread.Sleep(D(25, 45)); }
        Thread.Sleep(fast ? 30 : rnd.Next(30, 60)); // a game reads keys once a frame: held at least two frames
      } finally {
        for (int i = down.Count - 1; i >= 0; i--) { Send1(KeyIn(down[i], true)); if (i > 0) Thread.Sleep(D(15, 30)); }
        if (esc) Interlocked.Exchange(ref escOursUntil, DateTime.UtcNow.Ticks + 4000000);
      }
    }

    // for tests: the question and the bar as pictures, without showing a window
    public static void Preview(string dir, string lookJson, string who, string why, string other) {
      Look lk = Look.From(string.IsNullOrEmpty(lookJson) ? null : J().Deserialize<Dictionary<string, object>>(lookJson));
      using (Ask a = new Ask(who, why, other, lk)) using (Bitmap b = a.Render()) b.Save(System.IO.Path.Combine(dir, "ask.png"), ImageFormat.Png);
      Rectangle at;
      using (Bitmap b = Bar.RenderBar(lk, -1, out at)) b.Save(System.IO.Path.Combine(dir, "bar.png"), ImageFormat.Png);
      using (Bitmap b = Bar.RenderBar(lk, 0.3f, out at)) b.Save(System.IO.Path.Combine(dir, "bar-busy.png"), ImageFormat.Png);
      using (PilotCard p = new PilotCard()) {
        p.Mode = "fast"; p.State = "listening"; p.Control = true; p.Settle();
        using (Bitmap b = p.Render(lk, out at)) b.Save(System.IO.Path.Combine(dir, "pilot-idle.png"), ImageFormat.Png);
        p.Peek(2);
        using (Bitmap b = p.Render(lk, out at)) b.Save(System.IO.Path.Combine(dir, "pilot-keys.png"), ImageFormat.Png);
        p.State = "acting"; p.Busy = true; p.Step = "Clicking"; p.Heard = "Open Spotify and play my liked songs"; p.Settle(); p.Peek(1);
        using (Bitmap b = p.Render(lk, out at)) b.Save(System.IO.Path.Combine(dir, "pilot-busy.png"), ImageFormat.Png);
        p.Mode = "fast"; p.Voice = true; p.State = "speaking"; p.Busy = false; p.Heard = "Jump over the gap"; p.Said = "Got it, jumping now."; p.Settle();
        using (Bitmap b = p.Render(lk, out at)) b.Save(System.IO.Path.Combine(dir, "pilot-speak.png"), ImageFormat.Png);
        p.Mode = "work"; p.Voice = false; p.State = "thinking"; p.Control = false; p.Heard = "Put this window on the other monitor and make it full screen please, then open the newest PowerPoint from my desktop folder"; p.Said = ""; p.Settle(); p.Peek(1);
        using (Bitmap b = p.Render(lk, out at)) b.Save(System.IO.Path.Combine(dir, "pilot-text.png"), ImageFormat.Png);
      }
      using (KiteCursor k = new KiteCursor()) {
        k.Lk = lk; Rectangle wa = Screen.PrimaryScreen.WorkingArea;
        k.Place(wa.X + 300, wa.Y + 200, "", -1);
        using (Bitmap b = k.Render(out at)) b.Save(System.IO.Path.Combine(dir, "kite-cursor.png"), ImageFormat.Png);
        k.PlaceDoing("Ctrl+S");
        using (Bitmap b = k.Render(out at)) b.Save(System.IO.Path.Combine(dir, "kite-keys.png"), ImageFormat.Png);
        k.PlaceDoing("");
        k.Place(wa.X + 300, wa.Y + 200, "Opening Spotify now. Your liked songs start in a second, the first one is already loading.", 0.35f);
        using (Bitmap b = k.Render(out at)) b.Save(System.IO.Path.Combine(dir, "kite-bubble.png"), ImageFormat.Png);
        k.Place(wa.Right - 60, wa.Bottom - 60, "Done. It is on the other monitor now.", -1);
        using (Bitmap b = k.Render(out at)) b.Save(System.IO.Path.Combine(dir, "kite-corner.png"), ImageFormat.Png);
      }
    }
  }
}
