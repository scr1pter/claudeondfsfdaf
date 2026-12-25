# Temporary (packing rehearsal): the published Vector and the packed Vector Beta on one Windows, in PowerShell 5.1.
param([string]$Look, [string]$Beta = "")
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"
New-Item -ItemType Directory -Force $Look | Out-Null
Start-Transcript "$Look\steps.txt" | Out-Null
"PowerShell $($PSVersionTable.PSVersion), $((Get-CimInstance Win32_OperatingSystem).Caption)"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class Win {
  delegate bool Each(IntPtr h, IntPtr p);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)] public struct DEVMODE { [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string N; public short a, b, Size, c; public int d, e, f, g, h; public short i, j, k, l, m; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string F; public short o; public int Bpp, W, H, q, r, s, t, u, v, w, x, y, z; }
  [DllImport("user32.dll")] static extern int EnumDisplaySettings(string n, int m, ref DEVMODE d);
  [DllImport("user32.dll")] static extern int ChangeDisplaySettings(ref DEVMODE d, int f);
  public static int Screen(int w, int h) { var d = new DEVMODE(); d.Size = (short)Marshal.SizeOf(typeof(DEVMODE)); EnumDisplaySettings(null, -1, ref d); d.W = w; d.H = h; return ChangeDisplaySettings(ref d, 0); }
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int t, uint f);
  public struct RECT { public int L, T, R, B; }
  public class Found { public IntPtr H; public int Pid; public string Title; public int X, Y, W, T; }
  public static List<Found> All() { var l = new List<Found>(); EnumWindows((h, p) => { int id; GetWindowThreadProcessId(h, out id); RECT r; GetWindowRect(h, out r);
    var s = new StringBuilder(300); GetWindowText(h, s, 300); if (IsWindowVisible(h) && r.R - r.L > 200 && r.B - r.T > 100) l.Add(new Found { H = h, Pid = id, Title = s.ToString(), X = r.L, Y = r.T, W = r.R - r.L, T = r.B - r.T }); return true; }, IntPtr.Zero); return l; }
}
"@
[Win]::SetProcessDPIAware() | Out-Null
"screen: $([Win]::Screen(1600, 900)) (0 is changed)"; Start-Sleep 2; "  $([System.Windows.Forms.Screen]::PrimaryScreen.Bounds)"
$programs = "$env:LOCALAPPDATA\Programs"
$names = @{ Vector = "$programs\vector-desktop"; Beta = "$programs\vector-desktop-beta" }
$pics = New-Object System.Collections.ArrayList
$bad = New-Object System.Collections.ArrayList
function Check($ok, $text) { if ($ok) { "  OK   $text" } else { "  BAD  $text"; [void]$bad.Add($text) } }
function Shot($name) {
  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $i = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.X, $b.Y, 0, 0, $i.Size); $i.Save("$Look\$name.png")
  # Small, and in the log too, which is easier to reach than the artifact.
  $w = [Math]::Min(1400, $b.Width); $small = New-Object System.Drawing.Bitmap $i, $w, ([int]($b.Height * $w / $b.Width)); $m = New-Object IO.MemoryStream; $small.Save($m, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  $t = [Convert]::ToBase64String($m.ToArray()); [void]$pics.Add("PIC $name BEGIN"); for ($k = 0; $k -lt $t.Length; $k += 4000) { [void]$pics.Add("PIC $name " + $t.Substring($k, [Math]::Min(4000, $t.Length - $k))) }
  $g.Dispose(); $i.Dispose(); $small.Dispose()
}
function Procs($which) { @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($names[$which] + "\", "CurrentCultureIgnoreCase") }) }
function Ids($which) { (Procs $which | ForEach-Object ProcessId | Sort-Object) -join "," }
# The app's own process: the one that none of its other processes started.
function Main($which) { $all = @(Procs $which); $ids = @($all | ForEach-Object ProcessId); (@($all | Where-Object { $ids -notcontains $_.ParentProcessId } | Sort-Object CreationDate | ForEach-Object ProcessId) -join ",") }
function Windows($which) { $ids = @(Procs $which | ForEach-Object ProcessId); @([Win]::All() | Where-Object { $ids -contains $_.Pid }) }
function Exe($which) { (Get-ChildItem $names[$which] -Filter *.exe -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike "Uninstall*" -and $_.Name -ne "elevate.exe" } | Select-Object -First 1).FullName }
function Install($which, $file) {
  $t = Get-Date; $p = Start-Process $file -ArgumentList "/S" -PassThru -Wait
  "  installer ended with $($p.ExitCode) after $([int]((Get-Date) - $t).TotalSeconds) s"
  Check (Test-Path (Exe $which)) "$which is installed: $((Exe $which) -replace [regex]::Escape($env:USERPROFILE), '~')"
}
function Open($which) {
  $exe = Exe $which; if (-not $exe) { Check $false "$which cannot be started: no program"; return }
  # As a person starts it: the desktop's own shell opens it, not this script.
  Start-Process explorer.exe -ArgumentList "`"$exe`""
  $w = @(); for ($i = 0; $i -lt 90 -and $w.Count -eq 0; $i++) { Start-Sleep 1; $w = @(Windows $which) }
  Check ($w.Count -gt 0) "$which shows a window after $i s: $(($w | ForEach-Object { "'$($_.Title)' $($_.W)x$($_.T) at $($_.X),$($_.Y)" }) -join '; ')"
  Start-Sleep 12
}
function Front($which) { $w = @(Windows $which) | Select-Object -First 1; if ($w) { [Win]::ShowWindow($w.H, 9) | Out-Null; [Win]::SetWindowPos($w.H, [IntPtr](-1), 0, 0, 0, 0, 3) | Out-Null; [Win]::SetForegroundWindow($w.H) | Out-Null; Start-Sleep 2; [Win]::SetWindowPos($w.H, [IntPtr](-2), 0, 0, 0, 0, 3) | Out-Null } }
function Shut($which) { Procs $which | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; for ($i = 0; $i -lt 20 -and (Procs $which).Count; $i++) { Start-Sleep 1 } }
$mine = @("$env:APPDATA\ai.vector.app", "$env:LOCALAPPDATA\Programs\vector-desktop", "$env:LOCALAPPDATA\vector-desktop-updater", "$env:USERPROFILE\.vector", "$env:USERPROFILE\.config\vector", "$env:USERPROFILE\.local\share\vector", "$env:USERPROFILE\.local\state\vector", "$env:USERPROFILE\.cache\vector")
function Snapshot { $s = @{}; foreach ($d in $mine) { if (Test-Path $d) { Get-ChildItem $d -Recurse -File -Force -ErrorAction SilentlyContinue | ForEach-Object { $s[$_.FullName] = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256 -ErrorAction SilentlyContinue).Hash } } }; $s }
function Changed($a, $b) { @(@($a.Keys) + @($b.Keys) | Sort-Object -Unique | Where-Object { $a[$_] -ne $b[$_] }) }
function Entries { Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*", "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "Vector*" } | ForEach-Object { "  $($_.DisplayName) | $($_.DisplayVersion) | $($_.InstallLocation)" -replace [regex]::Escape($env:USERPROFILE), "~" } }
function Shortcuts { Get-ChildItem "$env:APPDATA\Microsoft\Windows\Start Menu", "$env:USERPROFILE\Desktop" -Recurse -Filter "Vector*.lnk" -ErrorAction SilentlyContinue | ForEach-Object { "  $($_.FullName)" -replace [regex]::Escape($env:USERPROFILE), "~" } }
function Links { "  vector:// opens: " + ((Get-ItemProperty "HKCU:\Software\Classes\vector\shell\open\command" -ErrorAction SilentlyContinue)."(default)" -replace [regex]::Escape($env:USERPROFILE), "~") }

"`n1. The published Vector"
curl.exe -fsSL -o "$env:TEMP\published.exe" https://github.com/scr1pter/claudeondfsfdaf/releases/download/v1.99.110/vector-desktop-1.99.110-win.exe
Install Vector "$env:TEMP\published.exe"
Entries; Shortcuts
Open Vector; Front Vector; Shot "1-vector"; Links
if (-not $Beta) { "`nProbe: only the published Vector"; "  processes: $((Procs Vector).Count)"; Shut Vector; Get-ChildItem "$env:APPDATA\ai.vector.app" | ForEach-Object { "  $($_.Name)" }; Stop-Transcript | Out-Null; $pics; exit $bad.Count }

"`n2. Vector Beta beside it, with Vector closed"
Shut Vector
[IO.File]::WriteAllText("$env:APPDATA\ai.vector.app\mine.txt", "written by the person")
$before = Snapshot; "  $($before.Count) files of Vector remembered"
Check (Test-Path $Beta) "the packed installer is here: $((Get-Item $Beta -ErrorAction SilentlyContinue).Length) bytes"
Install Beta $Beta
Entries; Shortcuts
$exe = Exe Beta; $v = (Get-Item $exe).VersionInfo
"  program: $($v.ProductName) | $($v.FileDescription) | $($v.ProductVersion) | $((Get-AuthenticodeSignature $exe).Status)"
"  build: $(Get-Content "$($names.Beta)\resources\vector-build.json" -Raw)"
Check ($v.ProductName -eq "Vector Beta") "its name is Vector Beta"
Open Beta; Front Beta; Shot "2-beta"; Links
"  its processes: $((Procs Beta | ForEach-Object Name | Sort-Object -Unique) -join ', ')"
$log = Get-ChildItem "$env:APPDATA\ai.vector.app.beta\logs" -Recurse -Filter main.log -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
if ($log) { Copy-Item $log.FullName "$Look\beta-main-log.txt"; Get-Content $log.FullName | Select-String "updat|practice" | Select-Object -First 12 | ForEach-Object { "  log: $_" } }
Check (Test-Path "$env:APPDATA\ai.vector.app.beta") "its own data folder ai.vector.app.beta"
"  folders with vector in the name:"; Get-ChildItem $env:APPDATA, $env:LOCALAPPDATA, $env:USERPROFILE, "$env:USERPROFILE\.config", "$env:USERPROFILE\.local\share", "$env:USERPROFILE\.local\state", "$env:USERPROFILE\.cache" -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "*vector*" } | ForEach-Object { "    $($_.FullName)" -replace [regex]::Escape($env:USERPROFILE), "~" }
Shut Beta
$diff = Changed $before (Snapshot)
Check ($diff.Count -eq 0) "nothing of Vector changed while Beta was installed and used ($($diff.Count) files)"
$diff | Select-Object -First 15 | ForEach-Object { "    $_" -replace [regex]::Escape($env:USERPROFILE), "~" }

"`n3. Both at once"
Open Vector; Open Beta
Shot "3-both"
$vec = Main Vector; $bet = Main Beta
Check ($vec -and $bet) "both run: Vector $vec; Beta $bet"
"`n4. Vector Beta is installed again while both run"
Install Beta $Beta; Start-Sleep 5
Check ((Main Vector) -eq $vec) "Vector keeps running: before $vec; now $(Main Vector)"
Check (@(Windows Vector).Count -gt 0) "Vector still shows its window"
"  Beta before $bet; now: $(Main Beta)"
Shot "4-beta-again"
"`n5. Vector Beta is removed while Vector runs"
if (-not (Ids Beta)) { Open Beta }
$vec = Main Vector
# The command that Windows' own Settings > Apps uses, with /S for "ask nothing".
$gone = Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" | Where-Object { $_.DisplayName -like "Vector Beta*" } | Select-Object -First 1
"  Windows' list says: $($gone.UninstallString -replace [regex]::Escape($env:USERPROFILE), '~') | quiet: $($gone.QuietUninstallString -replace [regex]::Escape($env:USERPROFILE), '~')"
Start-Process ([regex]::Match($gone.UninstallString, '"([^"]+)"').Groups[1].Value) -ArgumentList "/currentuser", "/S" -Wait
for ($i = 0; $i -lt 60 -and (Test-Path (Join-Path $names.Beta "vector-desktop-beta.exe")); $i++) { Start-Sleep 1 }; Start-Sleep 3
Check (-not (Ids Beta)) "Beta is closed"
Check (-not (Test-Path $names.Beta)) "its folder is gone"
Check ((Main Vector) -eq $vec) "Vector keeps running: before $vec; now $(Main Vector)"
Entries; Shortcuts; Links
"  Beta's data stay: $(Test-Path "$env:APPDATA\ai.vector.app.beta")"
Shot "5-beta-removed"
"`n6. The published Vector afterwards"
Shut Vector
Check ((Get-Content "$env:APPDATA\ai.vector.app\mine.txt" -Raw) -eq "written by the person") "the person's own file is there"
$gone = @($before.Keys | Where-Object { -not (Test-Path -LiteralPath $_) })
"  files of the first snapshot that are gone (Vector itself ran in between): $($gone.Count)"; $gone | Select-Object -First 10 | ForEach-Object { "    $_" -replace [regex]::Escape($env:USERPROFILE), "~" }
$app = @(Changed $before (Snapshot) | Where-Object { $_ -like "$($names.Vector)\*" }); Check ($app.Count -eq 0) "its program files are the same ($($app.Count) differ)"
Open Vector; Front Vector; Shot "6-vector-after"; Links
"`n7. The owner's way: a double click on Beta's installer, while Vector runs"
Check (-not (Test-Path $names.Beta)) "Beta is not installed before"
$vec = Main Vector
Start-Process explorer.exe -ArgumentList "`"$Beta`""
$w = @(); for ($i = 0; $i -lt 150 -and $w.Count -eq 0; $i++) { Start-Sleep 1; $w = @(Windows Beta) }
Check ($w.Count -gt 0) "Vector Beta is installed and opens by itself after $i s"
Start-Sleep 12; Front Beta; Shot "7-double-click"
Check ((Main Vector) -eq $vec) "Vector keeps running: before $vec; now $(Main Vector)"
"`n8. For the record: the published installer of today, run again while both run (its question is the old one)"
$bet = Main Beta; $vec = Main Vector; Install Vector "$env:TEMP\published.exe"; Start-Sleep 5
"  Vector before $vec; now $(Main Vector)"
"  Beta before $bet; now $(Main Beta)"
"`n9. The warning on an installer from the internet"
Shut Beta; Shut Vector
$mark = "$env:USERPROFILE\Downloads"; New-Item -ItemType Directory -Force $mark | Out-Null; Copy-Item $Beta "$mark\vector-desktop-1.99.120-win.exe"
Set-Content -LiteralPath "$mark\vector-desktop-1.99.120-win.exe" -Stream Zone.Identifier -Value "[ZoneTransfer]", "ZoneId=3", "HostUrl=https://github.com/"
"  SmartScreen: $((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer' -ErrorAction SilentlyContinue).SmartScreenEnabled)"
Start-Process explorer.exe -ArgumentList "`"$mark\vector-desktop-1.99.120-win.exe`""; Start-Sleep 15; Shot "9-warning"
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
function Press($label) {
  $c = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::NameProperty), $label
  $e = [System.Windows.Automation.AutomationElement]::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $c)
  if (-not $e) { "  no '$label' on the screen"; return }
  $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); "  pressed '$label'"
}
if (Test-Path $names.Beta) { "  Beta was installed" }
Press "More info"; Start-Sleep 2; Shot "9-more-info"
Press "Run anyway"
$w = @(); for ($i = 0; $i -lt 120 -and $w.Count -eq 0; $i++) { Start-Sleep 1; $w = @(Windows Beta) }
"  after Run anyway: Beta's window after $i s: $($w.Count)"; Start-Sleep 5; Shot "9-opened"
[Win]::All() | ForEach-Object { "  window: '$($_.Title)' $((Get-Process -Id $_.Pid -ErrorAction SilentlyContinue).ProcessName)" }
"`nBAD: $($bad.Count)"; $bad
Stop-Transcript | Out-Null
$pics
exit $bad.Count
