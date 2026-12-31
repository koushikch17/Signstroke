// desk.exe: test text window + key sender. C# 5. desk.exe "<title>" ; commands on stdin, one reply line each.
using System; using System.Drawing; using System.Runtime.InteropServices; using System.Text; using System.Threading; using System.Windows.Forms;
static class D {
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk, sc; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit, Size=40)] struct IN { [FieldOffset(0)] public uint type; [FieldOffset(8)] public KI ki; }
  [DllImport("user32")] static extern uint SendInput(uint n, IN[] i, int cb);
  [DllImport("user32")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr h);
  static void Key(ushort vk, bool up){ var a=new IN[1]; a[0].type=1; a[0].ki.vk=vk; a[0].ki.flags=(up?2u:0u)|(vk==0x5B?1u:0u); SendInput(1,a,40); }
  static void Tap(ushort vk){ Key(vk,false); Thread.Sleep(50); Key(vk,true); }
  [STAThread] static void Main(string[] a){
    var f=new Form(); f.Text=a.Length>0?a[0]:"desk"; f.Size=new Size(600,300); var b=new TextBox(); b.Multiline=true; b.Dock=DockStyle.Fill; if(a.Length>1&&a[1]=="password"){ b.Multiline=false; b.UseSystemPasswordChar=true; } f.Controls.Add(b);
    f.Shown+=delegate{ var t=new Thread(delegate(){ string s; while((s=Console.ReadLine())!=null){ string r="ok"; s=s.Trim();
      if(s=="front"){ for(int i=0;i<5&&GetForegroundWindow()!=(IntPtr)f.Invoke((Func<IntPtr>)delegate{ return f.Handle; });i++){ Tap(0x12); f.Invoke((Action)delegate{ f.WindowState=FormWindowState.Normal; SetForegroundWindow(f.Handle); b.Focus(); }); Thread.Sleep(200); } r=(bool)f.Invoke((Func<bool>)delegate{ b.Focus(); return GetForegroundWindow()==f.Handle&&b.Focused; })?"front":"notfront"; }
      else if(s=="text") r="text "+Convert.ToBase64String(Encoding.UTF8.GetBytes((string)f.Invoke((Func<string>)delegate{ return b.Text; })));
      else if(s=="clear") f.Invoke((Action)delegate{ b.Text=""; });
      else if(s=="win2"){ Tap(0x5B); Thread.Sleep(90); Tap(0x5B); } else if(s=="win1") Tap(0x5B); else if(s=="space2"){ Tap(0x20); Thread.Sleep(90); Tap(0x20); }
      else if(s=="esc") Tap(0x1B); else if(s=="enter") Tap(0x0D); else r="unknown";
      Console.Out.WriteLine(r); Console.Out.Flush(); } Environment.Exit(0); }); t.IsBackground=true; t.Start(); Console.Out.WriteLine("ready"); Console.Out.Flush(); };
    Application.Run(f); } }
