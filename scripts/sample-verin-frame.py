"""Sample a stable strip on the composed Windows desktop, never a WebView screenshot."""
import ctypes as ct
from ctypes import wintypes as wt
import json
import sys
import time

user, gdi = ct.windll.user32, ct.windll.gdi32
user.SetThreadDpiAwarenessContext(ct.c_void_p(-4))
pid, x, y, width = map(int, sys.argv[1:])
handles = []


@ct.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
def find(hwnd, _):
    owner = wt.DWORD()
    user.GetWindowThreadProcessId(hwnd, ct.byref(owner))
    if owner.value == pid:
        name = ct.create_unicode_buffer(128)
        user.GetClassNameW(hwnd, name, 128)
        if name.value == "Tauri Window":
            handles.append(hwnd)
    return True


user.EnumWindows(find, 0)
hwnd, = handles
rect = wt.RECT()
assert user.GetWindowRect(hwnd, ct.byref(rect))
x, y = rect.left + x, rect.top + y
for fn in [user.GetDC, gdi.CreateCompatibleDC, gdi.CreateCompatibleBitmap, gdi.SelectObject]:
    fn.restype = ct.c_void_p
screen = ct.c_void_p(user.GetDC(0))
dc = ct.c_void_p(gdi.CreateCompatibleDC(screen))
bitmap = ct.c_void_p(gdi.CreateCompatibleBitmap(screen, width, 4))
old = ct.c_void_p(gdi.SelectObject(dc, bitmap))
header = (ct.c_int * 11)(40, width, -4, 0x200001)
pixels = (ct.c_ubyte * (width * 16))()
samples = []
try:
    # Stay off the animated button. No screen data is saved, only pixel change counts.
    start = time.perf_counter()
    while time.perf_counter() - start < 1.3:
        assert user.GetWindowRect(hwnd, ct.byref(rect))
        assert user.IsWindowVisible(hwnd)
        assert gdi.BitBlt(dc, 0, 0, width, 4, screen, x, y, 0x40CC0020)
        assert gdi.GetDIBits(dc, bitmap, 0, 4, pixels, header, 0) == 4
        now = time.time_ns() // 1000000
        green = bytes(pixels)[1::16]
        if not samples:
            ref = green
            print('ready', flush=True)
        changed = sum(abs(a-b) > 5 for a, b in zip(green, ref))
        samples.append([now, changed / len(ref), rect.left, rect.top, rect.right, rect.bottom])
    print(json.dumps(samples))
finally:
    gdi.SelectObject(dc, old)
    gdi.DeleteObject(bitmap)
    gdi.DeleteDC(dc)
    user.ReleaseDC(0, screen)
