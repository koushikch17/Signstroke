// keys.exe: keyboard shortcut, target window, typing. C# 5 only: no $"" and no ?. Build with: npm run build:helper
// Start: spawn(keys.exe, ["win"|"space", String(process.pid)], {windowsHide:true}). Third argument "test": accept injected keys (tests only).
// in:  mode win|space | begin | listen | idle | hold | retarget <id> | insert <id> <b64 utf8> | return <id> <b64 utf8> | front <hwnd> [force]
// out: ready | error <why> | start <id> <hwnd> <exe> normal|elevated | stop | cancel | busy | target <id> <hwnd> <exe> normal|elevated
//      listening <id> | front ok|shown | inserted <id> ok|moved|gone|stale|password|elevated|modifier|blocked|error|partial:<chars sent>
// All output is UTF-8 without a BOM.
// listen: for our own practice box. Starts recording with a new id and NO target, and raises nothing; ends a hold. Then stop and cancel come as after start.
//      Silent when already recording. insert or return for its id says gone, until retarget <id> gives it a target.
// hold: recording is over, work in progress; a double press only says busy. After "stop" it is already held. idle: ready again, target kept.
// front: gives our review window focus only if the user is still in the target or in our app. force: after an explicit press.
// inserted: a focus class with "Edit" in it gets the text as one message and ok means it was read back; other apps get key packets and ok means Windows took them.
//      partial:0 from an edit control: the message was sent but not confirmed, so the text may be there or still arrive. Never send it again.
//      blocked: nothing at all was sent. From an edit control: it is read-only, did not answer in time, or holds over 1,000,000 characters.
//      partial:<n>: n characters went in before it stopped, also when a burst went in only in part. error: a fault before anything was sent.
//      The answer comes within about 4 s (edit controls), or 4 s + 20 ms a character (other apps). Out of time before sending: moved, modifier or blocked.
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
  [DllImport("user32",EntryPoint="SendMessageTimeoutW",CharSet=CharSet.Unicode)] static extern IntPtr Ask(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint ms, out IntPtr r); // returns 0 when it failed or timed out
  [DllImport("user32",EntryPoint="SendMessageTimeoutW",CharSet=CharSet.Unicode)] static extern IntPtr Ask(IntPtr h, uint m, IntPtr w, string l, uint f, uint ms, out IntPtr r);
  [DllImport("user32",EntryPoint="SendMessageTimeoutW",CharSet=CharSet.Unicode)] static extern IntPtr Ask(IntPtr h, uint m, IntPtr w, [Out] char[] l, uint f, uint ms, out IntPtr r);
  [DllImport("kernel32")] static extern IntPtr GetModuleHandle(string s);
  [DllImport("kernel32")] static extern IntPtr OpenProcess(uint a, bool i, uint pid);
  [DllImport("kernel32")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32")] static extern bool OpenProcessToken(IntPtr p, uint a, out IntPtr t);
  [DllImport("advapi32")] static extern bool GetTokenInformation(IntPtr t, int c, out int v, int n, out int r);
  // Windows UI Automation, only the two calls used. The order is that of UIAutomationClient.h (SDK 10.0.26100): the empty ones keep the places of the calls before.
  [ComImport,Guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IUia { void u1(); void u2(); void u3(); void u4(); void u5(); [PreserveSig] int GetFocusedElement(out IElement e); }
  [ComImport,Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IElement { void e1(); void e2(); void e3(); void e4(); void e5(); void e6(); void e7(); [PreserveSig] int GetCurrentPropertyValue(int id, out object v); }
  const uint LW=0x5B, RW=0x5C, SP=0x20, ESC=0x1B, MASK=0xE8; static readonly IntPtr MINE=(IntPtr)0x53494E;
  static readonly object gate=new object();                                          // held for microseconds only, never across Sleep or Insert
  static readonly BlockingCollection<Func<string>> outq=new BlockingCollection<Func<string>>();
  static volatile string mode="win"; static volatile bool rec, reset, busy; static bool test; static uint appPid;
  static HP keep; static IntPtr hook; static System.Windows.Forms.Timer replay;
  static uint lastDown, tapAt, downAt, held, heldAt, swallowUp, startAt, quietAt; static bool clean;
  static readonly Stopwatch clock=new Stopwatch(); static int limit, given;          // one insert or return: its clock, its deadline in ms, and the characters sent so far (-1: nothing)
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
  static void Start(){ if(busy){ Say("busy"); return; } target=candW; tFocus=candF; rec=true; startAt=Now(); Tell("start",++id); Eye(target,true); }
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
    if(back){ while((GetAsyncKeyState(0x0D)&0x8000)!=0){ if(clock.ElapsedMilliseconds>1500) return "modifier"; Thread.Sleep(20); } // Enter on Type it, still held: its repeats must not reach his app
      long from=clock.ElapsedMilliseconds; Raise(w); while(clock.ElapsedMilliseconds-from<1200&&(GetForegroundWindow()!=w||Focus()!=f)) Thread.Sleep(20); }
    if(GetForegroundWindow()!=w||Focus()!=f) return "moved";
    bool edit=Cls(f).IndexOf("Edit",StringComparison.OrdinalIgnoreCase)>=0; int style=GetWindowLong(f,-16);
    if(edit){ if((style&0x20)!=0) return "password"; IntPtr r;                        // rich edits can hide text without that style, so ask too (EM_GETPASSWORDCHAR)
      if(Ask(f,0xD2,IntPtr.Zero,IntPtr.Zero,2,Left(300),out r)==IntPtr.Zero) return "blocked"; if(r!=IntPtr.Zero) return "password"; } // no answer: it may be a password box, so nothing is sent. Not "password", because we do not know
    if(Secret(w)) return "password";
    string shell=Cls(w); if(shell=="Progman"||shell=="WorkerW") return "blocked";      // the empty desktop takes keys, but the text would be nowhere
    var c=text.ToCharArray(); for(int i=0;i<c.Length;i++) if(char.IsControl(c[i])||c[i]=='\u2028'||c[i]=='\u2029') c[i]=' ';
    if(c.Length==0) return "ok"; if(edit) return Direct(w,f,new string(c),(style&0x800)!=0);
    limit+=20*c.Length;
    for(int i=0;i<c.Length;){
      for(long from=clock.ElapsedMilliseconds;Mods();){ if(clock.ElapsedMilliseconds-from>1000) return Ended("modifier"); Thread.Sleep(20); }
      if(GetForegroundWindow()!=w||Focus()!=f) return Ended("moved"); if(clock.ElapsedMilliseconds>=limit) return Ended("blocked");
      int m=Math.Min(16,c.Length-i); if(i+m<c.Length&&char.IsHighSurrogate(c[i+m-1])&&char.IsLowSurrogate(c[i+m])) m--; // an emoji is never split across bursts
      var a=new IN[m*2];
      for(int j=0;j<m;j++) for(int u=0;u<2;u++){ a[j*2+u].type=1; a[j*2+u].ki.sc=c[i+j]; a[j*2+u].ki.flags=4u|(u==1?2u:0u); a[j*2+u].ki.extra=MINE; }
      int went=(int)SendInput((uint)a.Length,a,Marshal.SizeOf(typeof(IN))); if(went>0) given=i+(went+1)/2; // events are down, up, down, up: a character counts once its down went in
      if(went<a.Length){ if(went%2==1) Send(a[went]); return Ended("blocked"); } // stopped between down and up: try to let that key go
      i+=m; Thread.Sleep(8);
    } return "ok";
  }
  // Password boxes on web pages are no Windows control: ask UI Automation whether the focused element hides its text. Only that yes or no, the kind of element and its process are read.
  // Only browsers are asked: apps built on Electron can take the question for a screen reader and change how they work. One thread does all the asking, so a call that hangs costs one
  // thread and holds up nobody. No clear answer in 300 ms: type as before.
  // Browsers build this information only after somebody asks, and until then show just a pane. So the first question goes out when the target is known, and a Chromium window
  // without a clear answer gets until WARM ms after that question. Usually it takes under 700 ms, but once Edge needed over 950.
  const int WARM=2500; static readonly string[] BROWSERS={"chrome","msedge","brave","opera","vivaldi","firefox"};
  static readonly object eyes=new object(); static int asked, answered; static bool secret, sure; static IntPtr eyeW; static long eyeAt; static readonly Stopwatch up=Stopwatch.StartNew(); // eyes: held for microseconds only
  static int Eye(IntPtr w, bool first){ lock(eyes){ eyeW=w; if(first) eyeAt=up.ElapsedMilliseconds; asked++; Monitor.PulseAll(eyes); return asked; } }
  static bool Secret(IntPtr w){
    bool chromium=Cls(w).StartsWith("Chrome_WidgetWin_",StringComparison.Ordinal); var t=Stopwatch.StartNew();
    lock(eyes){ int n=Eye(w,false), max=(int)Left(chromium?(int)Math.Max(300,WARM-(up.ElapsedMilliseconds-eyeAt)):300);
      for(;;){ int left=max-(int)t.ElapsedMilliseconds; if((answered==n&&sure)||left<=0) return answered==n&&secret; Monitor.Wait(eyes,left); } }
  }
  static void Eyes(){
    IUia u=null; int seen=0; IntPtr w=IntPtr.Zero; long at=-1; bool browser=false; for(;;){
      int n; bool fresh; lock(eyes){ while(asked==seen) Monitor.Wait(eyes); n=seen=asked; fresh=eyeW!=w||eyeAt!=at; w=eyeW; at=eyeAt; }
      if(fresh) browser=Array.IndexOf(BROWSERS,Exe(w).ToLowerInvariant())>=0;
      if(!browser){ lock(eyes){ answered=n; secret=false; sure=true; Monitor.PulseAll(eyes); } continue; }
      for(int k=0;k<25;k++){                                                          // the page may not be there yet: ask again for about 4 s, or until the next question
        bool yes=false, ok=false; IElement e=null;
        try{ if(u==null) u=(IUia)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("ff48dba4-60ef-4201-aa87-54103eef594e"))); object v;
          if(u.GetFocusedElement(out e)==0&&e!=null&&e.GetCurrentPropertyValue(30002,out v)==0&&v is int&&(uint)(int)v!=appPid){
            int kind=e.GetCurrentPropertyValue(30003,out v)==0&&v is int?(int)v:0; yes=e.GetCurrentPropertyValue(30019,out v)==0&&v is bool&&(bool)v; ok=yes||(kind!=0&&kind!=50030&&kind!=50032&&kind!=50033); } // a document, window or pane: perhaps only the shell around the box
        }catch(Exception){ u=null; } if(e!=null) try{ Marshal.ReleaseComObject(e); }catch(Exception){}
        lock(eyes){ answered=n; secret=yes; sure=ok; Monitor.PulseAll(eyes); if(ok||asked!=n) break; Monitor.Wait(eyes,k<10?50:250); if(asked!=n) break; }
      }
    }
  }
  static string Ended(string why){ return given<0?why:"partial:"+given; }              // why is only true while nothing was sent
  static uint Left(int ms){ return (uint)Math.Max(1,Math.Min(ms,limit-clock.ElapsedMilliseconds)); }
  // Edit controls: Notepad garbles key packets, so the text goes in as one EM_REPLACESEL at the cursor (can be undone, no clipboard) and is read back, in memory only.
  // Nothing is sent, and the answer is "blocked", when the text before cannot be read in time, is over 1,000,000 characters, or the box is read-only (EM_REPLACESEL would
  // change it anyway). Without the text before we could not tell our insert from the same words already there, and typing keys instead could garble. After the send: ok or partial:0 only.
  // Every wait is cut to what is left of the 4 s deadline, and nothing is sent in its last second, so the app's 5 s limit holds.
  static string Direct(IntPtr w, IntPtr f, string t, bool readOnly){
    if(readOnly) return "blocked"; string old=Read(f,1000000); if(old==null||limit-clock.ElapsedMilliseconds<1000) return "blocked";
    if(GetForegroundWindow()!=w||Focus()!=f) return "moved";
    IntPtr r; given=0; if(Ask(f,0xC2,(IntPtr)1,t,2,Left(2000),out r)==IntPtr.Zero) return Ended(null);
    string now=Read(f,1000000+2*t.Length); return now!=null&&Landed(old,now,t)?"ok":Ended(null);
  }
  static string Read(IntPtr f, int max){                                             // null: failed, too slow or too long. Room for twice the length: some controls count a line end as 1 but copy \r\n
    IntPtr r; if(Ask(f,0x0E,IntPtr.Zero,IntPtr.Zero,2,Left(400),out r)==IntPtr.Zero||r.ToInt64()<0||r.ToInt64()>max) return null;
    var b=new char[(int)r*2+2]; if(Ask(f,0x0D,(IntPtr)b.Length,b,2,Left(400),out r)==IntPtr.Zero||r.ToInt64()<0||r.ToInt64()>b.Length) return null;
    return new string(b,0,(int)r).Replace("\r\n","\n").Replace('\r','\n');
  }
  static int Count(string s, string t){ int n=0; for(int i=s.IndexOf(t,StringComparison.Ordinal);i>=0;i=s.IndexOf(t,i+1,StringComparison.Ordinal)) n++; return n; }
  static bool Landed(string old, string now, string t){                              // one more copy than before, or t stands exactly where old and now differ (it replaced a selection)
    if(Count(now,t)>Count(old,t)) return true; if(now==old||now.Length<t.Length) return false;
    int max=Math.Min(old.Length,now.Length),p=0,e=0; while(p<max&&old[p]==now[p]) p++; while(e<max&&old[old.Length-1-e]==now[now.Length-1-e]) e++;
    int q=Math.Max(0,now.Length-t.Length-e); return q<=p&&q+t.Length<=now.Length&&now.IndexOf(t,q,Math.Min(p-q+t.Length,now.Length-q),StringComparison.Ordinal)>=0;
  }
  static bool Raise(IntPtr w){                                                       // a dummy key first: Windows lets the last sender of input change the foreground
    if(w==IntPtr.Zero||!IsWindow(w)) return false; if(GetForegroundWindow()==w) return true;
    Send(Key(MASK,false),Key(MASK,true)); SetForegroundWindow(w); for(var t=Stopwatch.StartNew();t.ElapsedMilliseconds<450&&GetForegroundWindow()!=w;) Thread.Sleep(20); return GetForegroundWindow()==w;
  }
  static void Command(string s){
    var p=s.Split(' ');
    if(p[0]=="mode"&&p.Length>1) lock(gate){ mode=p[1]; tapAt=0; clean=false; }
    else if(p[0]=="idle"||p[0]=="hold") lock(gate){ if(rec) quietAt=Now(); rec=false; busy=p[0]=="hold"; }
    else if(p[0]=="begin"){ lock(gate){ if(!rec){ Capture(); Start(); } } if(rec) Raise(target); }              // Ctrl+Alt+S and tray
    else if(p[0]=="listen") lock(gate){ if(!rec){ target=tFocus=IntPtr.Zero; tapAt=0; busy=false; rec=true; startAt=Now(); Say("listening "+(++id)); } } // our practice box: no Capture, no Raise
    else if(p[0]=="retarget"&&p.Length>1) lock(gate){ if(int.Parse(p[1])==id){ Capture(); target=candW; tFocus=candF; Tell("target",id); Eye(target,true); } }
    else if(p[0]=="front"&&p.Length>1){ var h=GetForegroundWindow(); Say("front "+((p.Length>2||h==target||!External(h))&&Raise(new IntPtr(long.Parse(p[1])))?"ok":"shown")); } // review window: take focus only if the user is still where they started
    else if((p[0]=="insert"||p[0]=="return")&&p.Length>2){ string r; clock.Restart(); limit=4000; given=-1; try{ r=Insert(int.Parse(p[1]),Encoding.UTF8.GetString(Convert.FromBase64String(p[2])),p[0]=="return"); }catch(Exception){ r=Ended("error"); } Say("inserted "+p[1]+" "+r); }
  }
  static bool Install(){ var h=SetWindowsHookEx(13,keep,GetModuleHandle(null),0); if(h==IntPtr.Zero) return false; if(hook!=IntPtr.Zero) UnhookWindowsHookEx(hook); hook=h; return true; }
  [STAThread] static void Main(string[] a){
    if(a.Length>0) mode=a[0]; if(a.Length>1) uint.TryParse(a[1],out appPid); test=a.Length>2&&a[2]=="test";
    var o=new Thread(delegate(){ try{ var u=new System.IO.StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)); foreach(var f in outq.GetConsumingEnumerable()){ u.WriteLine(f()); u.Flush(); } }catch(Exception){ Environment.Exit(0); } }); o.IsBackground=true; o.Start(); // one writer keeps order; a full pipe never blocks the hook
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
    var y=new Thread(Eyes); y.IsBackground=true; y.Start();
    Say(Install()?"ready":"error hook");
    var t=new Thread(delegate(){ string s; while((s=Console.ReadLine())!=null){ try{ Command(s.Trim()); }catch(Exception){ Say("error input"); } } Environment.Exit(0); }); // parent died -> exit
    t.IsBackground=true; t.Start(); Application.Run();
  }
}
