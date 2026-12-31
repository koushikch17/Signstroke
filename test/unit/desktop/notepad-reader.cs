// reader.exe: only looks, never changes or focuses anything. For notepad-measure.mjs. C# 5. Commands on stdin, one reply line each:
// find <b64 title part> -> hwnd <n>|none      look -> look <front hwnd> <focus hwnd> <focus class>|- <focus style> <b64 title of front>|-      read <hwnd> -> text <b64 utf8>|fail length|fail text
using System; using System.Runtime.InteropServices; using System.Text;
static class R {
  [StructLayout(LayoutKind.Sequential)] struct GTI { public int cb; public uint fl; public IntPtr act, focus, cap, menu, move, caret; public int l,t,r,b; }
  delegate bool EP(IntPtr h, IntPtr l);
  [DllImport("user32")] static extern bool EnumWindows(EP p, IntPtr l);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] static extern bool GetGUIThreadInfo(uint t, ref GTI g);
  [DllImport("user32")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32",EntryPoint="SendMessageTimeoutW",CharSet=CharSet.Unicode)] static extern IntPtr Ask(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint ms, out IntPtr r);
  [DllImport("user32",EntryPoint="SendMessageTimeoutW",CharSet=CharSet.Unicode)] static extern IntPtr Ask(IntPtr h, uint m, IntPtr w, [Out] char[] l, uint f, uint ms, out IntPtr r);
  static string Cls(IntPtr h){ var s=new StringBuilder(128); GetClassName(h,s,128); return s.ToString(); }
  static string Title(IntPtr h){ var s=new StringBuilder(512); GetWindowText(h,s,512); return s.ToString(); }
  static string B64(string s){ return s.Length==0?"-":Convert.ToBase64String(Encoding.UTF8.GetBytes(s)); }
  static string Find(string part){
    IntPtr hit=IntPtr.Zero; EnumWindows(delegate(IntPtr h, IntPtr l){ if(IsWindowVisible(h)&&Cls(h)=="Notepad"&&Title(h).IndexOf(part,StringComparison.OrdinalIgnoreCase)>=0){ hit=h; return false; } return true; },IntPtr.Zero);
    return hit==IntPtr.Zero?"none":"hwnd "+hit.ToInt64();
  }
  static string Look(){
    var g=new GTI(); g.cb=Marshal.SizeOf(typeof(GTI)); IntPtr w=GetForegroundWindow(), f=GetGUIThreadInfo(0,ref g)?g.focus:IntPtr.Zero; string c=Cls(f).Replace(' ','_');
    return "look "+w.ToInt64()+" "+f.ToInt64()+" "+(c.Length==0?"-":c)+" 0x"+GetWindowLong(f,-16).ToString("X8")+" "+B64(Title(w));
  }
  static string Read(IntPtr h){
    IntPtr r; if(Ask(h,0x0E,IntPtr.Zero,IntPtr.Zero,2,2000,out r)==IntPtr.Zero) return "fail length";
    var b=new char[(int)r*2+2]; if(Ask(h,0x0D,(IntPtr)b.Length,b,2,2000,out r)==IntPtr.Zero) return "fail text";
    return "text "+B64(new string(b,0,(int)r));
  }
  static void Main(){
    string s; while((s=Console.ReadLine())!=null){ string o; var p=s.Trim().Split(' ');
      try{ o=p[0]=="find"?Find(Encoding.UTF8.GetString(Convert.FromBase64String(p[1]))):p[0]=="look"?Look():p[0]=="read"?Read(new IntPtr(long.Parse(p[1]))):"unknown"; }catch(Exception e){ o="fail "+e.GetType().Name; }
      Console.Out.WriteLine(o); Console.Out.Flush(); }
  }
}
