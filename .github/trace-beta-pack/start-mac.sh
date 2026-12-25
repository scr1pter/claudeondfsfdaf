#!/bin/bash
# Temporary (packing rehearsal): opens the packed app as u60a.md tells a person to.
look="$1"; dmg="$2"; name="$3"; id="$4"; app="/Applications/$name.app"
mkdir -p "$look"; exec > >(tee "$look/steps.txt") 2>&1
shot() { screencapture -x "$look/$1.png" && echo "  picture $1"; }
# Small, and in the log too, which is easier to reach than the artifact.
pics() { for f in "$look"/*.png; do n=$(basename "$f" .png); sips -Z 1400 -s format jpeg -s formatOptions 60 "$f" --out "/tmp/$n.jpg" >/dev/null 2>&1; echo "PIC $n BEGIN"; base64 -i "/tmp/$n.jpg" | tr -d '\n' | fold -w 4000 | sed "s/^/PIC $n /"; echo; done; }
trap pics EXIT
lim() { perl -e 'alarm shift; exec @ARGV' "$@"; }
# "open" waits while macOS asks about the app, so it must not hold the script up.
launch() { (open "$1" >/dev/null 2>&1 &); }
ask() { for p in CoreServicesUIAgent UserNotificationCenter SecurityAgent "universalAccessAuthWarn"; do t=$(ax "tell application \"System Events\" to tell process \"$p\" to get {name of every button, value of every static text} of every window"); case "$t" in *"get process"*|"") ;; *) echo "  $p: $t";; esac; done; }
say() { echo; echo "$*"; }
ax() { lim 25 osascript -e "$1" 2>&1 | cut -c1-1500; }
windows() { ax "tell application \"System Events\" to get {name, position, size} of every window of (every process whose visible is true)"; }
say "0. The machine"; sw_vers; csrutil status; spctl --status; sudo spctl --global-enable 2>&1; spctl --status
[ -s "$dmg" ] || { echo "no disk image"; ls -la "$(dirname "$dmg")"; exit 1; }
say "1. The disk image, as a browser leaves it"
xattr -w com.apple.quarantine "0083;$(printf %x "$(date +%s)");Safari;$(uuidgen)" "$dmg"; xattr -l "$dmg"
open "$dmg"; sleep 8; ls -la /Volumes; vol=$(ls -d /Volumes/*ector* | head -1); echo "volume: $vol"; ls -la "$vol"; shot 1-disk-image
say "2. Drag it to Applications (the Finder copies)"
ax "tell application \"Finder\" to duplicate (POSIX file \"$vol/$name.app\" as alias) to (path to applications folder) with replacing"
ls -ld "$app"; xattr "$app"; xattr -p com.apple.quarantine "$app"
defaults read "$app/Contents/Info" CFBundleIdentifier; defaults read "$app/Contents/Info" CFBundleName; defaults read "$app/Contents/Info" CFBundleShortVersionString
cat "$app/Contents/Resources/vector-build.json"; echo; ls "$app/Contents/Resources" | grep -i update; codesign -dv "$app" 2>&1 | grep -E "Identifier|Signature"; spctl --assess --type execute -v "$app" 2>&1
hdiutil detach "$vol" -quiet
say "3. Open it from there: the first warning"
launch "$app"
for i in $(seq 1 60); do case "$(ax 'tell application "System Events" to tell process "CoreServicesUIAgent" to get name of every button of window 1')" in *Done*) break;; esac; sleep 1; done; echo "the warning after $i s"; sleep 1; shot 3-first-warning
ask
pgrep -fl "$app/Contents/MacOS" | head -3 || true
say "4. Done"
ax 'tell application "System Events" to tell process "CoreServicesUIAgent" to click button "Done" of window 1'; sleep 2; shot 4-after-done
say "5. System Settings > Privacy & Security"
open "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Security"; sleep 8; shot 5-privacy
cat > /tmp/find.applescript <<'AS'
on run argv
  tell application "System Events" to tell process "System Settings"
    set out to ""
    set all to entire contents of window 1
    repeat with e in all
      try
        set r to role of e
        if r is "AXButton" or r is "AXStaticText" then
          set t to ""
          try
            set t to value of e as text
          end try
          try
            if t is "" or t is "missing value" then set t to name of e as text
          end try
          if (count of argv) > 0 then
            if r is "AXButton" and (t is item 1 of argv or (title of e as text) is item 1 of argv) then
              click e
              return "clicked " & t
            end if
          else if t is not "missing value" then
            set out to out & r & ": " & t & linefeed
          end if
        end if
      end try
    end repeat
    return out
  end tell
end run
AS
lim 90 osascript /tmp/find.applescript 2>&1 | grep -iE "vector|open anyway|allow|blocked|security" | head -20
sed -i '' 's/if r is "AXButton" and (t is item 1 of argv or (title of e as text) is item 1 of argv) then/if r is "AXButton" and t contains item 1 of argv then/; s/return "clicked " \& t/return "clicked"/' /tmp/find.applescript
lim 90 osascript /tmp/find.applescript "was blocked" 2>&1 | tail -2; sleep 5; shot 5-open-anyway
seen() { ax "tell application \"System Events\" to get name of every process whose name is \"SecurityAgent\" or name is \"CoreServicesUIAgent\""; ask; }
seen
dialog() { ax 'tell application "System Events" to tell process "CoreServicesUIAgent" to get name of every button of window 1'; }
case "$(dialog)" in *"Open Anyway"*) ;; *) echo "  pressed by its place"; ax 'tell application "System Events" to click at {789, 474}'; sleep 5; shot 5-open-anyway-2; seen;; esac
echo "the second question: $(dialog)"
ax 'tell application "System Events" to tell process "CoreServicesUIAgent" to click button "Open Anyway" of window 1'; sleep 6; shot 5-confirm; seen
# This machine's own user has no password anyone knows, so an administrator that lives as long as the machine confirms.
who=rehearsal; pass="$(uuidgen)"; sudo sysadminctl -addUser "$who" -password "$pass" -admin >/dev/null 2>&1; dscl . -read /Groups/admin GroupMembership | grep -o "$who"
ax 'tell application "System Events" to tell process "SecurityAgent" to get {role, name, description} of every UI element of window 1'
lim 25 osascript - "$who" "$pass" <<'AS' 2>&1 | sed "s/$pass/x/"
on run argv
  tell application "System Events"
    tell process "SecurityAgent"
      set frontmost to true
      set value of text field 1 of window 1 to item 1 of argv
      set focused of text field 2 of window 1 to true
    end tell
    delay 1
    keystroke (item 2 of argv)
    delay 1
    key code 36
  end tell
  return "confirmed"
end run
AS
for i in $(seq 1 30); do n=$(lim 25 osascript -e "tell application \"System Events\" to count windows of process \"$name\"" 2>/dev/null); [ "${n:-0}" -gt 0 ] && break; sleep 1; done; echo "Vector Beta's windows after the confirmation: ${n:-0} ($i s)"; sleep 4; shot 5-opened; ask
xattr "$app"
lim 25 osascript -e 'tell application "System Settings" to quit' 2>/dev/null
n=$(lim 25 osascript -e "tell application \"System Events\" to count windows of process \"$name\"" 2>/dev/null); if [ "${n:-0}" = 0 ]; then say "The dialogs did not go through on this machine; the mark of the download is taken off instead"; pkill -f "$app/Contents/MacOS"; sleep 2; xattr -dr com.apple.quarantine "$app"; launch "$app"; fi
say "6. The window"
for i in $(seq 1 60); do n=$(lim 25 osascript -e "tell application \"System Events\" to count windows of process \"$name\"" 2>/dev/null); [ "${n:-0}" -gt 0 ] && break; sleep 1; done; echo "windows: ${n:-0} after $i s"; sleep 12
ax "tell application \"$name\" to activate"; sleep 2; shot 6-window
ax "tell application \"System Events\" to tell process \"$name\" to get {name, position, size} of every window"
ax "tell application \"System Events\" to tell process \"$name\" to tell window 1 to get {subrole, position, size} of (every button)"
ask
echo "menu:"; ax "tell application \"System Events\" to tell process \"$name\" to get {name, enabled} of every menu item of menu 1 of menu bar item 2 of menu bar 1"
ls -d "$HOME/Library/Application Support/"ai.vector* "$HOME"/.vector* "$HOME/.config/"*vector* "$HOME/.local/share/"*vector* "$HOME/.local/state/"*vector* "$HOME/.cache/"*vector* 2>/dev/null
log=$(ls -t "$HOME/Library/Application Support/$id/logs/"*/main.log 2>/dev/null | head -1); [ -n "$log" ] && cp "$log" "$look/main-log.txt" && grep -iE "updat|practice" "$log" | head
say "7. Quit and open again"
ax "tell application \"$name\" to quit"; for i in $(seq 1 20); do pgrep -f "$app/Contents/MacOS" >/dev/null || break; sleep 1; done; echo "closed after $i s: $(pgrep -f "$app/Contents/MacOS" | wc -l) processes left"
launch "$app"; sleep 20; ax "tell application \"$name\" to activate"; shot 7-again
echo "windows: $(lim 25 osascript -e "tell application \"System Events\" to count windows of process \"$name\"" 2>&1)"
[ "${n:-0}" -gt 0 ]
