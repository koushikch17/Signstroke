// guard.exe: the safety half of the run with the real keys.exe. C# 5. It sends every key and click of the run, and only into windows the run opened.
// It never notes which key a person pressed, only that one was. "guard.exe look": no hooks, sends nothing (for --dry). "guard.exe last": no hooks, only release (the last check).
// One reply line for each command, starting with the command's word. yes or no <why>:
//   own <pid>            windows of this process are ours          page <b64 title part>   a Notepad window whose title has this is ours
//   arm | disarm         watch the front window: a strange one gives "!foreign". Person's input and the lock screen are always watched after handsoff
//   handsoff             from now on a person's key, click, wheel or mouse move over 10 px gives "!touched"
//   safe [hwnd]          is the front window ours (and this one), the screen unlocked, nobody at the keyboard?
//   ours <hwnd>          press win2|win1|space2|space1|esc|k <hwnd>          raise <hwnd>          click <x> <y> <pid>   (physical pixels)
//   window <pid>         mark | seen   the front windows since mark: hwnd/class/exe,...
//   state                state <locked|open> <notepad windows> <keys down or none>          release   lets go of keys that are down
using System; using System.Collections.Generic; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text; using System.Threading; using System.Windows.Forms;
static class G {
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk, sc; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct MI { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit, Size=40)] struct IN { [FieldOffset(0)] public uint type; [FieldOffset(8)] public KI ki; [FieldOffset(8)] public MI mi; } // x64
  [StructLayout(LayoutKind.Sequential)] struct PT { public int x, y; }
  [StructLayout(LayoutKind.Sequential)] struct KB { public uint vk, sc, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct MS { public PT pt; public uint data, flags, time; public IntPtr extra; }
  delegate IntPtr HP(int n, IntPtr w, IntPtr l); delegate bool EP(IntPtr h, IntPtr l);
  [DllImport("user32",SetLastError=true)] static extern IntPtr SetWindowsHookEx(int id, HP p, IntPtr m, uint t);
  [DllImport("user32")] static extern IntPtr CallNextHookEx(IntPtr h, int n, IntPtr w, IntPtr l);
  [DllImport("kernel32")] static extern IntPtr GetModuleHandle(string s);
  [DllImport("user32")] static extern uint SendInput(uint n, IN[] i, int cb);
  [DllImport("user32")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32")] static extern bool EnumWindows(EP p, IntPtr l);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32")] static extern short GetAsyncKeyState(int vk);
  [DllImport("user32")] static extern IntPtr WindowFromPoint(PT p);
  [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32")] static extern bool GetCursorPos(out PT p);
  [DllImport("user32")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32",SetLastError=true)] static extern IntPtr OpenInputDesktop(uint f, bool inherit, uint access);
  [DllImport("user32")] static extern bool CloseDesktop(IntPtr d);
  [DllImport("user32",CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h, int i, StringBuilder s, int n, out int need);
  static readonly object say=new object(), gate=new object();
  static readonly HashSet<uint> pids=new HashSet<uint>(); static readonly List<string> seen=new List<string>();
  static volatile bool armed, handsoff, touched, told; static string page; static IntPtr lastSeen; static PT home; static bool homeKnown; static long quietUntil;
  static readonly Stopwatch clock=Stopwatch.StartNew(); static HP k1, m1;
  static readonly int[] MODS={0x5B,0x5C,0x10,0x11,0x12};

  static void Say(string s){ lock(say){ Console.Out.WriteLine(s); Console.Out.Flush(); } }
  static uint Pid(IntPtr h){ uint p; GetWindowThreadProcessId(h,out p); return p; }
  static string Cls(IntPtr h){ var s=new StringBuilder(128); GetClassName(h,s,128); return s.Length==0?"-":s.ToString().Replace(' ','_').Replace(',','_').Replace('/','_'); }
  static string Title(IntPtr h){ var s=new StringBuilder(512); GetWindowText(h,s,512); return s.ToString(); }
  static string Exe(IntPtr h){ try{ return Process.GetProcessById((int)Pid(h)).ProcessName.Replace(' ','_'); }catch(Exception){ return "unknown"; } }
  static bool Ours(IntPtr h){ if(h==IntPtr.Zero||!IsWindow(h)) return false; lock(gate){ if(pids.Contains(Pid(h))) return true; return page!=null&&Cls(h)=="Notepad"&&Title(h).IndexOf(page,StringComparison.OrdinalIgnoreCase)>=0; } }
  /** The lock screen's picture lies on the normal desktop, so its window is looked at too. */
  static bool Locked(){ var f=Exe(GetForegroundWindow()); if(f=="LockApp"||f=="LogonUI") return true; var d=OpenInputDesktop(0,false,1); if(d==IntPtr.Zero) return true; int n; var s=new StringBuilder(64); bool ok=GetUserObjectInformation(d,2,s,128,out n); CloseDesktop(d); return !ok||s.ToString()!="Default"; }
  static string Down(){ var a=new List<string>(); foreach(int v in MODS) if((GetAsyncKeyState(v)&0x8000)!=0) a.Add("0x"+v.ToString("X2")); return a.Count==0?"none":string.Join(",",a.ToArray()); }

  static void Key(int vk, bool up){ var a=new IN[1]; a[0].type=1; a[0].ki.vk=(ushort)vk; a[0].ki.flags=(up?2u:0u)|(vk==0x5B||vk==0x5C?1u:0u); SendInput(1,a,40); }
  static void Mouse(uint flags){ var a=new IN[1]; a[0].type=0; a[0].mi.flags=flags; SendInput(1,a,40); }
  /** Why no key may go out now, or null. */
  static string Why(IntPtr want){
    if(touched) return "a person used the keyboard or mouse"; if(Locked()) return "the screen is locked";
    var h=GetForegroundWindow(); for(int t=0;t<15&&h==IntPtr.Zero;t++){ Thread.Sleep(10); h=GetForegroundWindow(); } // for a moment between two windows there is none
    if(!Ours(h)) return "the front window is not ours: "+Cls(h)+" "+Exe(h);
    return want!=IntPtr.Zero&&h!=want?"another window of ours is in front: "+Cls(h):null;
  }
  static string Press(string what, IntPtr h){
    int vk=what.StartsWith("win")?0x5B:what.StartsWith("space")?0x20:what=="esc"?0x1B:what=="k"?0x4B:0, times=what.EndsWith("2")?2:1; if(vk==0||h==IntPtr.Zero) return "no unknown key";
    if(Down()!="none") return "no a key is already down: "+Down();
    for(int i=0;i<times;i++){
      if(i>0) Thread.Sleep(90); var w=Why(h); if(w!=null) return "no "+w;              // looked at right before each key goes down
      try{ Key(vk,false); Thread.Sleep(50); }finally{ Key(vk,true); }                   // and it always comes up again
    }
    return "yes";
  }
  static string Raise(IntPtr h){
    if(!Ours(h)) return "no not ours"; if(touched||Locked()) return "no "+Why(IntPtr.Zero);
    for(int i=0;i<4&&GetForegroundWindow()!=h;i++){
      if(i>0){ Key(0xE8,false); Key(0xE8,true); }                                       // a key no program knows. Windows lets the last sender of input change the front window. Never Alt: that opens menus
      SetForegroundWindow(h); for(int t=0;t<25&&GetForegroundWindow()!=h;t++) Thread.Sleep(15);
    }
    return GetForegroundWindow()==h?"yes":"no Windows refused";
  }
  static bool Under(PT p, uint pid){ var h=GetAncestor(WindowFromPoint(p),2); return h!=IntPtr.Zero&&Pid(h)==pid; }
  static string Click(int x, int y, uint pid){
    var w=Why(IntPtr.Zero); if(w!=null) return "no "+w; PT p,old; p.x=x; p.y=y; if(!Under(p,pid)) return "no another window lies there"; if(!GetCursorPos(out old)) return "no no pointer";
    lock(gate) quietUntil=clock.ElapsedMilliseconds+400;                                 // our own move is not the person's
    SetCursorPos(x,y); Thread.Sleep(60); bool ok=Under(p,pid)&&!touched; if(ok){ try{ Mouse(2); Thread.Sleep(40); }finally{ Mouse(4); } Thread.Sleep(40); }
    SetCursorPos(old.x,old.y); lock(gate){ homeKnown=false; quietUntil=clock.ElapsedMilliseconds+150; } return ok?"yes":"no another window lies there";
  }
  static void Touched(string what){ if(!handsoff||touched) return; touched=true; Say("!touched "+what); }
  static IntPtr OnKey(int n, IntPtr w, IntPtr l){ if(n>=0){ var k=(KB)Marshal.PtrToStructure(l,typeof(KB)); if((k.flags&0x12)==0) Touched("key"); } return CallNextHookEx(IntPtr.Zero,n,w,l); }
  static IntPtr OnMouse(int n, IntPtr w, IntPtr l){
    if(n>=0){ var m=(MS)Marshal.PtrToStructure(l,typeof(MS)); if((m.flags&3)==0){
      if((int)w!=0x200) Touched("click"); else lock(gate){ if(clock.ElapsedMilliseconds<quietUntil||!homeKnown){ home=m.pt; homeKnown=true; } else if(Math.Abs(m.pt.x-home.x)>10||Math.Abs(m.pt.y-home.y)>10) Touched("move"); } } }
    return CallNextHookEx(IntPtr.Zero,n,w,l);
  }
  static void Watch(){
    for(int i=0;;i++){ Thread.Sleep(10);
      if(handsoff&&!told&&i%20==0&&Locked()){ told=true; Say("!locked"); }
      var h=GetForegroundWindow(); if(h==IntPtr.Zero||h==lastSeen) { if(!armed||h==IntPtr.Zero) continue; } 
      if(h!=lastSeen){ lastSeen=h; lock(seen) seen.Add(h.ToInt64()+"/"+Cls(h)+"/"+Exe(h)); }
      if(armed&&!Ours(h)){ armed=false; Say("!foreign "+Cls(h)+" "+Exe(h)); }            // Start, a dialog, another app: whatever it is, the run ends
    }
  }
  static string Window(uint pid){ IntPtr hit=IntPtr.Zero; EnumWindows(delegate(IntPtr h, IntPtr l){ if(Pid(h)==pid&&IsWindowVisible(h)&&Title(h).Length>0){ hit=h; return false; } return true; },IntPtr.Zero); return hit.ToInt64().ToString(); }
  static int Notepads(){ int n=0; EnumWindows(delegate(IntPtr h, IntPtr l){ if(IsWindowVisible(h)&&Cls(h)=="Notepad") n++; return true; },IntPtr.Zero); return n; }
  static string Do(string[] p){
    Func<int,IntPtr> hwnd=delegate(int i){ return p.Length>i?new IntPtr(long.Parse(p[i])):IntPtr.Zero; };
    switch(p[0]){
      case "own": lock(gate) pids.Add(uint.Parse(p[1])); return "yes";
      case "page": lock(gate) page=Encoding.UTF8.GetString(Convert.FromBase64String(p[1])); return page.Length>10?"yes":"no too short";
      case "arm": { var w=Why(IntPtr.Zero); if(w!=null) return "no "+w; armed=true; return "yes"; }
      case "disarm": armed=false; return "yes";
      case "handsoff": lock(gate) homeKnown=false; handsoff=true; return "yes";
      case "safe": { var w=Why(hwnd(1)); return w==null?"yes":"no "+w; }
      case "ours": return Ours(hwnd(1))?"yes":"no "+Cls(hwnd(1))+" "+Exe(hwnd(1));
      case "press": return Press(p[1],hwnd(2));
      case "raise": return Raise(hwnd(1));
      case "click": return Click(int.Parse(p[1]),int.Parse(p[2]),uint.Parse(p[3]));
      case "window": return Window(uint.Parse(p[1]));
      case "mark": { var h=GetForegroundWindow(); lock(seen){ seen.Clear(); seen.Add(h.ToInt64()+"/"+Cls(h)+"/"+Exe(h)); } return "yes"; }
      case "seen": lock(seen) return string.Join(",",seen.ToArray());
      case "state": return (Locked()?"locked":"open")+" "+Notepads()+" "+Down();
      case "release": { string d=Down(); if(d!="none"){ Key(0xE8,false); Key(0xE8,true); foreach(int v in MODS) if((GetAsyncKeyState(v)&0x8000)!=0) Key(v,true); } return d; } // the unknown key first: letting go of Windows then does not open Start
      default: return "no unknown command";
    }
  }
  [STAThread] static void Main(string[] a){
    try{ SetProcessDpiAwarenessContext((IntPtr)(-4)); }catch(Exception){}                // so that x and y are real pixels on every screen
    bool look=a.Length>0&&a[0]=="look", last=a.Length>0&&a[0]=="last";
    if(!look&&!last){ k1=OnKey; m1=OnMouse; if(SetWindowsHookEx(13,k1,GetModuleHandle(null),0)==IntPtr.Zero||SetWindowsHookEx(14,m1,GetModuleHandle(null),0)==IntPtr.Zero){ Say("no hooks"); return; } var w=new Thread(Watch); w.IsBackground=true; w.Start(); }
    var t=new Thread(delegate(){ string s; while((s=Console.ReadLine())!=null){ var p=s.Trim().Split(' '); string r; try{ r=(look&&p[0]!="state")||(last&&p[0]!="release")?"no only looking":Do(p); }catch(Exception e){ r="no "+e.GetType().Name; } Say(p[0]+" "+r); } Environment.Exit(0); }); // the run died: so do we
    t.IsBackground=true; t.Start(); Say("ready"); Application.Run();
  }
}
