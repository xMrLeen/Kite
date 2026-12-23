// A player's own volume for the music card (public/media.js): compiled by lib/media.ps1 the first time it is needed (Add-Type, ~0.2 s).
// Windows' media controls have play/pause but no volume, so this goes through Core Audio, like the volume mixer does.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace ChorusAudio {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom {}

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
  }
  [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection {
    [PreserveSig] int GetCount(out int n);
    [PreserveSig] int Item(int i, out IMMDevice d);
  }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
  }
  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 {
    [PreserveSig] int GetAudioSessionControl(IntPtr g, int f, out IntPtr c);
    [PreserveSig] int GetSimpleAudioVolume(IntPtr g, int f, out IntPtr v);
    [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e);
  }
  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator {
    [PreserveSig] int GetCount(out int n);
    [PreserveSig] int GetSession(int i, out IAudioSessionControl2 s);
  }
  [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    [PreserveSig] int GetState(out int state);
    [PreserveSig] int GetDisplayName(out IntPtr name);
    [PreserveSig] int SetDisplayName(IntPtr v, IntPtr ctx);
    [PreserveSig] int GetIconPath(out IntPtr p);
    [PreserveSig] int SetIconPath(IntPtr v, IntPtr ctx);
    [PreserveSig] int GetGroupingParam(out Guid g);
    [PreserveSig] int SetGroupingParam(IntPtr g, IntPtr ctx);
    [PreserveSig] int RegisterAudioSessionNotification(IntPtr n);
    [PreserveSig] int UnregisterAudioSessionNotification(IntPtr n);
    [PreserveSig] int GetSessionIdentifier(out IntPtr id);
    [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr id);
    [PreserveSig] int GetProcessId(out uint pid);
  }
  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISimpleAudioVolume {
    [PreserveSig] int SetMasterVolume(float level, ref Guid ctx);
    [PreserveSig] int GetMasterVolume(out float level);
    [PreserveSig] int SetMute(int mute, ref Guid ctx);
    [PreserveSig] int GetMute(out int mute);
  }

  // A player's own volume, the one in Windows' volume mixer: every audio session of its processes, on every output device.
  public static class AppVolume {
    static Guid Ctx = Guid.Empty;
    static Dictionary<uint, string> names = new Dictionary<uint, string>();
    static string NameOf(uint pid) {
      string n;
      if (names.TryGetValue(pid, out n)) return n;
      try { n = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch { n = ""; }
      if (names.Count > 400) names.Clear();
      names[pid] = n; return n;
    }
    // level < 0: leave it; mute < 0: leave it. Returns { volume 0..1, muted 0/1, sessions found } of the loudest active session.
    public static float[] Apply(string[] procs, float level, int mute) {
      var want = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
      foreach (var p in procs) if (!string.IsNullOrEmpty(p)) want.Add(p.ToLowerInvariant());
      float bestVol = -1f; int bestMute = 0, found = 0, bestActive = -1;
      if (want.Count == 0) return new float[] { -1f, 0f, 0f };
      var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
      IMMDeviceCollection devs;
      if (en.EnumAudioEndpoints(0, 1, out devs) != 0) return new float[] { -1f, 0f, 0f };
      int dn; devs.GetCount(out dn);
      Guid iid = typeof(IAudioSessionManager2).GUID;
      for (int d = 0; d < dn; d++) {
        IMMDevice dev; if (devs.Item(d, out dev) != 0) continue;
        object o; if (dev.Activate(ref iid, 23, IntPtr.Zero, out o) != 0) continue;
        var mgr = (IAudioSessionManager2)o;
        IAudioSessionEnumerator se; if (mgr.GetSessionEnumerator(out se) != 0) continue;
        int sn; se.GetCount(out sn);
        for (int i = 0; i < sn; i++) {
          IAudioSessionControl2 s; if (se.GetSession(i, out s) != 0 || s == null) continue;
          uint pid; s.GetProcessId(out pid);
          if (pid == 0 || !want.Contains(NameOf(pid))) continue;
          var v = (ISimpleAudioVolume)s;
          if (level >= 0) v.SetMasterVolume(Math.Max(0f, Math.Min(1f, level)), ref Ctx);
          if (mute >= 0) v.SetMute(mute, ref Ctx);
          float cur; int m; v.GetMasterVolume(out cur); v.GetMute(out m);
          int st; s.GetState(out st); int active = st == 1 ? 1 : 0;
          found++;
          if (active > bestActive || (active == bestActive && cur > bestVol)) { bestActive = active; bestVol = cur; bestMute = m; }
        }
      }
      return new float[] { bestVol, bestMute != 0 ? 1f : 0f, found };
    }
  }
}
