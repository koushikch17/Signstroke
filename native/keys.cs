// keys.exe: keyboard shortcut, target window, typing. C# 5 only: no $"" and no ?. Build with: npm run build:helper
// Start: spawn(keys.exe, ["win"|"space", String(process.pid)], {windowsHide:true}). Third argument "test": accept injected keys (tests only).
// in:  mode win|space | begin | idle | hold | retarget <id> | insert <id> <b64 utf8> | return <id> <b64 utf8> | front <hwnd> [force]
// out: ready | error <why> | start <id> <hwnd> <exe> normal|elevated | stop | cancel | busy | target <id> <hwnd> <exe> normal|elevated
//      front ok|shown | inserted <id> ok|moved|gone|stale|password|elevated|modifier|blocked|error|partial:<chars sent>
// hold: recording is over, work in progress; a double press only says busy. After "stop" it is already held. idle: ready again, target kept.
// front: gives our review window focus only if the user is still in the target or in our app. force: after an explicit press.
// "return" must be sent while our review window is STILL foreground; hide it only after "inserted" comes back.
using System; using System.Collections.Concurrent; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text; using System.Threading; using System.Windows.Forms; using Microsoft.Win32;
static class K {
  [StructLayout(LayoutKind.Sequential)] struct KB { public uint vk, sc, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk, sc; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit, Size=40)] struct IN { [FieldOffset(0)] public uint type; [FieldOffset(8)] public KI ki; } // x64 layout
  [StructLayout(LayoutKind.Sequential)] struct GTI { public int cb; public uint fl; public IntPtr act, focus, cap, menu, move, caret; public int l,t,r,b; }
  delegate IntPtr HP(int n, IntPtr w, IntPtr l);
  [DllImport("user32",SetLastError=true)] static extern IntPtr SetWindowsHookEx(int id, HP p, IntPtr m, uint t);
  [DllImport("user32")] static extern bool UnhookWindowsHookEx(IntPtr h);
  [DllImport("user32")] static extern IntPtr CallNextHookEx(IntPtr h, int n, IntPtr w, IntPtr l);
  [DllImport("user32",SetLastError=true)] static extern uint SendInput(uint n, IN[] i, int cb);
  [DllImport("user32")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32")] static extern bool GetGUIThreadInfo(uint t, ref GTI g);
  [DllImport("user32")] static extern short GetAsyncKeyState(int vk);
  [DllImport("user32")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("kernel32")] static extern IntPtr GetModuleHandle(string s);
  [DllImport("kernel32")] static extern IntPtr OpenProcess(uint a, bool i, uint pid);
  [DllImport("kernel32")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32")] static extern bool OpenProcessToken(IntPtr p, uint a, out IntPtr t);
  [DllImport("advapi32")] static extern bool GetTokenInformation(IntPtr t, int c, out int v, int n, out int r);
  const uint LW=0x5B, RW=0x5C, SP=0x20, ESC=0x1B, MASK=0xE8; static readonly IntPtr MINE=(IntPtr)0x53494E;
  static readonly object gate=new object();                                          // held for microseconds only, never across Sleep or Insert
  static readonly BlockingCollection<Func<string>> outq=new BlockingCollection<Func<string>>();
  static volatile string mode="win"; static volatile bool rec, reset, busy; static bool test; static uint appPid;
  static HP keep; static IntPtr hook; static System.Windows.Forms.Timer replay;
  static uint lastDown, tapAt, downAt, held, heldAt, swallowUp, startAt, quietAt; static bool clean;
  static IntPtr candW, candF, target, tFocus, lastW, lastF; static int id;
  static void Say(string s){ outq.Add(delegate{ return s; }); }
  static uint Now(){ return (uint)Environment.TickCount|1u; }
  static IN Raw(uint vk, uint sc, bool ext, bool up){ var i=new IN(); i.type=1; i.ki.vk=(ushort)vk; i.ki.sc=(ushort)sc; i.ki.flags=(up?2u:0u)|(ext?1u:0u); i.ki.extra=MINE; return i; }
  static IN Key(uint vk, bool up){ return Raw(vk,0,vk==LW||vk==RW,up); }
  static bool Send(params IN[] a){ return SendInput((uint)a.Length,a,Marshal.SizeOf(typeof(IN)))==a.Length; }
  static IntPtr Focus(){ var g=new GTI(); g.cb=Marshal.SizeOf(typeof(GTI)); return GetGUIThreadInfo(0,ref g)?g.focus:IntPtr.Zero; }
  static string Cls(IntPtr h){ var s=new StringBuilder(128); GetClassName(h,s,128); return s.ToString(); }
  static uint Pid(IntPtr h){ uint p; GetWindowThreadProcessId(h,out p); return p; }
  static bool External(IntPtr h){ if(h==IntPtr.Zero||Pid(h)==appPid) return false; var c=Cls(h); return c!="Shell_TrayWnd"&&c!="Shell_SecondaryTrayWnd"&&c!="NotifyIconOverflowWindow"&&c!="TopLevelWindowForOverflowXamlIsland"; }
  static void Capture(){ var h=GetForegroundWindow(); if(External(h)){ candW=h; candF=Focus(); } else { candW=lastW; candF=lastF; } }
  static int Elev(IntPtr proc){ IntPtr t; if(!OpenProcessToken(proc,8,out t)) return -1; int v,n; bool ok=GetTokenInformation(t,20,out v,4,out n); CloseHandle(t); return ok?(v!=0?1:0):-1; }
  static bool Elevated(IntPtr w){ if(Elev(GetCurrentProcess())==1) return false; var p=OpenProcess(0x1000,false,Pid(w)); if(p==IntPtr.Zero) return true; int e=Elev(p); CloseHandle(p); return e!=0; }
  static string Exe(IntPtr w){ try{ return Process.GetProcessById((int)Pid(w)).ProcessName.Replace(' ','_'); }catch(Exception){ return "unknown"; } }
  static void Start(){ if(busy){ Say("busy"); return; } target=candW; tFocus=candF; rec=true; startAt=Now(); Tell("start",++id); }
  static void Tell(string what, int n){ var w=target; outq.Add(delegate{ return what+" "+n+" "+w.ToInt64()+" "+Exe(w)+" "+(Elevated(w)?"elevated":"normal"); }); }
  static void Fire(){ if(!rec){ Start(); return; } if(Now()-startAt<600) return; rec=false; busy=true; quietAt=Now(); Say("stop"); } // <600: a third tap is not a stop
  static bool Mods(){ foreach(int v in new[]{0x10,0x11,0x12,0x5B,0x5C}) if((GetAsyncKeyState(v)&0x8000)!=0) return true; return false; }
  static bool OtherMods(){ foreach(int v in new[]{0x10,0x11,0x12}) if((GetAsyncKeyState(v)&0x8000)!=0) return true; return false; }
  static IntPtr Hook(int n, IntPtr w, IntPtr l){
    if(n<0) return CallNextHookEx(IntPtr.Zero,n,w,l);
    var k=(KB)Marshal.PtrToStructure(l,typeof(KB)); if(k.extra==MINE||((k.flags&0x10)!=0&&!test)) return CallNextHookEx(IntPtr.Zero,n,w,l);
    bool eat; lock(gate){
      bool up=(k.flags&0x80)!=0, repeat=!up&&held==k.vk&&k.time-heldAt<1500;         // 1500: an up lost to the lock screen cannot wedge the key
      if(!up&&!repeat&&swallowUp==k.vk) swallowUp=0;
      eat=up?Up(k):(repeat?swallowUp==k.vk:Down(k));
      if(up){ if(held==k.vk) held=0; } else { held=k.vk; heldAt=k.time; if(!repeat) lastDown=k.time; }
    }
    return eat?(IntPtr)1:CallNextHookEx(IntPtr.Zero,n,w,l);
  }
  static bool Down(KB k){
    bool win=k.vk==LW||k.vk==RW;
    if(rec&&k.vk==ESC&&!Mods()){ rec=false; quietAt=Now(); swallowUp=k.vk; Say("cancel"); return true; }
    if(mode=="win"){
      if(!win){ clean=false; bool pend=tapAt!=0&&replay.Enabled; tapAt=0; if(!pend) return false;
        replay.Stop(); return Send(Key(LW,false),Key(LW,true),Raw(k.vk,k.sc,(k.flags&1)!=0,false)); } // Win then typing fast: open Start first, then deliver the key
      replay.Stop(); clean=!OtherMods(); downAt=k.time; if(tapAt==0&&!rec) Capture(); return false;
    }
    if(k.vk==SP&&!Mods()&&!busy){
      if(rec){ swallowUp=SP; tapAt=0; Fire(); return true; }
      if(tapAt!=0&&k.time-tapAt<=300){ tapAt=0; swallowUp=SP; Fire(); return true; }  // 2nd space never reaches the app
      if(k.time-lastDown>=400){ tapAt=k.time; Capture(); } else tapAt=0;
      return false;
    }
    tapAt=0; return false;
  }
  static bool Up(KB k){
    if(swallowUp==k.vk){ swallowUp=0; return true; }
    if(mode!="win"||(k.vk!=LW&&k.vk!=RW)) return false;
    if(!clean||k.time-downAt>250){ tapAt=0; return false; }                         // Win+X, or a long hold: untouched
    if(!Send(Key(MASK,false),Key(MASK,true),Key(k.vk,true))){ tapAt=0; return false; } // injection refused: let the real release through, never leave Win stuck
    if(rec){ tapAt=0; Fire(); }
    else if(quietAt!=0&&k.time-quietAt<1500) tapAt=0;                              // stop tapped twice, or just after hands-down: do not open Start
    else if(tapAt!=0&&k.time-tapAt<=650){ tapAt=0; Fire(); }
    else { tapAt=k.time; replay.Start(); }
    return true;
  }
  static string Insert(int n, string text, bool back){
    IntPtr w,f; lock(gate){ if(n!=id) return "stale"; w=target; f=tFocus; }
    if(w==IntPtr.Zero||!IsWindow(w)) return "gone"; if(Elevated(w)) return "elevated";
    if(back){ Raise(w); for(int i=0;i<50&&(GetForegroundWindow()!=w||Focus()!=f);i++) Thread.Sleep(20); }
    if(GetForegroundWindow()!=w||Focus()!=f) return "moved";
    if((GetWindowLong(f,-16)&0x20)!=0&&Cls(f).IndexOf("Edit",StringComparison.OrdinalIgnoreCase)>=0) return "password";
    var c=text.ToCharArray(); for(int i=0;i<c.Length;i++) if(char.IsControl(c[i])||c[i]=='\u2028'||c[i]=='\u2029') c[i]=' ';
    for(int i=0;i<c.Length;){
      for(int j=0;Mods();j++){ if(j>50) return i==0?"modifier":"partial:"+i; Thread.Sleep(20); }
      if(GetForegroundWindow()!=w||Focus()!=f) return i==0?"moved":"partial:"+i;
      int m=i+1<c.Length&&char.IsHighSurrogate(c[i])?2:1;                              // one character at a time, an emoji as one pair
      var a=new IN[m*2];
      for(int j=0;j<m;j++) for(int u=0;u<2;u++){ a[j*2+u].type=1; a[j*2+u].ki.sc=c[i+j]; a[j*2+u].ki.flags=4u|(u==1?2u:0u); a[j*2+u].ki.extra=MINE; }
      if(!Send(a)) return i==0?"blocked":"partial:"+i; i+=m; Thread.Sleep(15);
    } return "ok";
  }
  static bool Raise(IntPtr w){                                                       // a dummy key first: Windows lets the last sender of input change the foreground
    if(w==IntPtr.Zero||!IsWindow(w)) return false; if(GetForegroundWindow()==w) return true;
    Send(Key(MASK,false),Key(MASK,true)); SetForegroundWindow(w); for(int i=0;i<15&&GetForegroundWindow()!=w;i++) Thread.Sleep(20); return GetForegroundWindow()==w;
  }
  static void Command(string s){
    var p=s.Split(' ');
    if(p[0]=="mode"&&p.Length>1) lock(gate){ mode=p[1]; tapAt=0; clean=false; }
    else if(p[0]=="idle"||p[0]=="hold") lock(gate){ if(rec) quietAt=Now(); rec=false; busy=p[0]=="hold"; }
    else if(p[0]=="begin"){ lock(gate){ if(!rec){ Capture(); Start(); } } if(rec) Raise(target); }              // Ctrl+Alt+S and tray
    else if(p[0]=="retarget"&&p.Length>1) lock(gate){ if(int.Parse(p[1])==id){ Capture(); target=candW; tFocus=candF; Tell("target",id); } }
    else if(p[0]=="front"&&p.Length>1){ var h=GetForegroundWindow(); Say("front "+((p.Length>2||h==target||!External(h))&&Raise(new IntPtr(long.Parse(p[1])))?"ok":"shown")); } // review window: take focus only if the user is still where they started
    else if((p[0]=="insert"||p[0]=="return")&&p.Length>2){ string r; try{ r=Insert(int.Parse(p[1]),Encoding.UTF8.GetString(Convert.FromBase64String(p[2])),p[0]=="return"); }catch(Exception){ r="error"; } Say("inserted "+p[1]+" "+r); }
  }
  static bool Install(){ var h=SetWindowsHookEx(13,keep,GetModuleHandle(null),0); if(h==IntPtr.Zero) return false; if(hook!=IntPtr.Zero) UnhookWindowsHookEx(hook); hook=h; return true; }
  [STAThread] static void Main(string[] a){
    if(a.Length>0) mode=a[0]; if(a.Length>1) uint.TryParse(a[1],out appPid); test=a.Length>2&&a[2]=="test";
    var o=new Thread(delegate(){ try{ foreach(var f in outq.GetConsumingEnumerable()){ Console.Out.WriteLine(f()); Console.Out.Flush(); } }catch(Exception){ Environment.Exit(0); } }); o.IsBackground=true; o.Start(); // one writer keeps order; a full pipe never blocks the hook
    if(IntPtr.Size!=8){ Say("error build-x64"); Thread.Sleep(300); return; }
    try{ Process.GetCurrentProcess().PriorityClass=ProcessPriorityClass.High; }catch(Exception){}
    keep=Hook; replay=new System.Windows.Forms.Timer(); replay.Interval=400;
    replay.Tick+=delegate{ lock(gate){ replay.Stop(); if(tapAt!=0){ tapAt=0; Send(Key(LW,false),Key(LW,true)); } } };
    int beat=0; var keepUp=new System.Windows.Forms.Timer(); keepUp.Interval=250;
    keepUp.Tick+=delegate{ lock(gate){
      var h=GetForegroundWindow(); if(External(h)){ lastW=h; lastF=Focus(); }
      if(reset){ reset=false; held=swallowUp=tapAt=0; clean=false; replay.Stop(); if(rec){ rec=false; Say("cancel"); } beat=120; }
      if(++beat>=120&&held==0&&tapAt==0){ beat=0; if(!Install()) Say("error hook"); }     // Windows drops slow hooks silently: renew every 30 s
    } }; keepUp.Start();
    SystemEvents.SessionSwitch+=delegate{ reset=true; }; SystemEvents.PowerModeChanged+=delegate(object s, PowerModeChangedEventArgs e){ if(e.Mode!=PowerModes.StatusChange) reset=true; };
    Say(Install()?"ready":"error hook");
    var t=new Thread(delegate(){ string s; while((s=Console.ReadLine())!=null){ try{ Command(s.Trim()); }catch(Exception){ Say("error input"); } } Environment.Exit(0); }); // parent died -> exit
    t.IsBackground=true; t.Start(); Application.Run();
  }
}
