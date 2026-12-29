param(
  [Parameter(Mandatory = $true)][int]$AppProcessId,
  [ValidateSet('Inspect', 'Cursor', 'Capture')][string]$Action = 'Inspect',
  [int]$X,
  [int]$Y,
  [string]$CapturePath
)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class TaskbarProbe {
 public delegate bool EnumProc(IntPtr hwnd, IntPtr p);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb,IntPtr p);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h,StringBuilder b,int n);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out Rect r);
 [DllImport("user32.dll")] public static extern IntPtr GetWindowLongPtr(IntPtr h,int n);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
 [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd,uint flags);
 [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr monitor,ref MonitorInfo info);
 [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
 [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point p);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);
 [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);
 [StructLayout(LayoutKind.Sequential)] public struct MonitorInfo {public int Size;public Rect Monitor;public Rect Work;public uint Flags;}
 [StructLayout(LayoutKind.Sequential)] public struct Rect {public int Left,Top,Right,Bottom;}
 [StructLayout(LayoutKind.Sequential)] public struct Point {public int X,Y;}
}
'@
[void][TaskbarProbe]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
if ($Action -eq 'Cursor') {
  if (![TaskbarProbe]::SetCursorPos($X, $Y)) { throw 'SetCursorPos failed' }
  return
}
$rows = [System.Collections.Generic.List[object]]::new()
$callback = [TaskbarProbe+EnumProc]{ param($h,$p)
  [uint32]$windowProcessId = 0
  [void][TaskbarProbe]::GetWindowThreadProcessId($h,[ref]$windowProcessId)
  if ($windowProcessId -eq $AppProcessId) {
    $title = [System.Text.StringBuilder]::new(512)
    [void][TaskbarProbe]::GetWindowText($h,$title,512)
    if ($title.ToString() -eq 'Verin' -or $title.ToString() -eq 'FloatTodo') { $rows.Add($h) }
  }
  return $true
}
[void][TaskbarProbe]::EnumWindows($callback,[IntPtr]::Zero)
if ($rows.Count -eq 0) { throw 'Verin test window not found' }
$h = [IntPtr]$rows[0]
$rect = [TaskbarProbe+Rect]::new()
if (![TaskbarProbe]::GetWindowRect($h,[ref]$rect)) { throw 'GetWindowRect failed' }
$info = [TaskbarProbe+MonitorInfo]::new()
$info.Size = [System.Runtime.InteropServices.Marshal]::SizeOf($info)
if (![TaskbarProbe]::GetMonitorInfo([TaskbarProbe]::MonitorFromWindow($h,2),[ref]$info)) { throw 'GetMonitorInfo failed' }
$cursor = [TaskbarProbe+Point]::new()
[void][TaskbarProbe]::GetCursorPos([ref]$cursor)
$point = [TaskbarProbe+Point]::new()
$point.X = [int](($rect.Left + $rect.Right) / 2)
$point.Y = [int](($rect.Top + $rect.Bottom) / 2)
$pointRoot = [TaskbarProbe]::GetAncestor([TaskbarProbe]::WindowFromPoint($point),2)
$result = [pscustomobject]@{
  handle=$h.ToInt64(); x=$rect.Left; y=$rect.Top
  width=$rect.Right-$rect.Left; height=$rect.Bottom-$rect.Top
  right=$rect.Right; bottom=$rect.Bottom; monitor=$info.Monitor; work=$info.Work
  dpi=[TaskbarProbe]::GetDpiForWindow($h); cursor=$cursor
  visible=[TaskbarProbe]::IsWindowVisible($h)
  topmost=(([TaskbarProbe]::GetWindowLongPtr($h,-20).ToInt64() -band 8) -ne 0)
  trayOnly=(([TaskbarProbe]::GetWindowLongPtr($h,-20).ToInt64() -band 0x40080) -eq 0x80)
  foreground=[TaskbarProbe]::GetForegroundWindow().ToInt64(); pointRoot=$pointRoot.ToInt64()
}
if ($Action -eq 'Capture') {
  if (!$CapturePath) { throw 'CapturePath is required' }
  Add-Type -AssemblyName System.Drawing
  $left = [Math]::Max($info.Monitor.Left, $rect.Left - 80)
  $top = [Math]::Max($info.Monitor.Top, $rect.Top - 150)
  $width = [Math]::Min($info.Monitor.Right, $rect.Right + 80) - $left
  $height = [Math]::Min($info.Monitor.Bottom, $rect.Bottom + 40) - $top
  $bitmap = [System.Drawing.Bitmap]::new($width,$height)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.CopyFromScreen($left,$top,0,0,$bitmap.Size)
    $bitmap.Save($CapturePath)
  } finally {
    $graphics.Dispose()
    $bitmap.Dispose()
  }
}
$result | ConvertTo-Json -Depth 4 -Compress
