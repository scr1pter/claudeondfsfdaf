#!/bin/bash
# Takes the Accessibility right away from the owner of an active event tap and measures what the Mac's input does.
# It can take the keyboard and the mouse of the whole Mac, and it writes into TCC.db: a disposable GitHub Mac only.
set -euo pipefail

if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ]]; then
  echo "This takes the keyboard and the mouse away. It runs only on a disposable GitHub Mac." >&2
  exit 2
fi

HERE=$(cd "$(dirname "$0")" && pwd)
OUT="$RUNNER_TEMP/tap-freeze"
TCC="/Library/Application Support/com.apple.TCC/TCC.db"
LAB="$OUT/taplab"
HOLDER="$OUT/TapHolder.app"
HOLDER_ID=ai.vector.trace.tapholder
LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
mkdir -p "$OUT"

stamp() { /usr/bin/perl -MTime::HiRes=time -e 'printf "%.0f", time * 1000'; }

phase() { # run, phase
  printf '{"at":%s,"phase":"%s"}\n' "$(stamp)" "$2" >> "$OUT/$1.phases.jsonl"
  echo "$1: $2"
}

# What TCC keeps beside a grant. An ad hoc signature has no team, so this names the hash of exactly this build.
requirement() { # app -> hex
  codesign -d -r- "$1" 2>/dev/null | awk -F ' => ' '/designated/ { print $2 }' > "$OUT/requirement.txt"
  csreq -r "$OUT/requirement.txt" -b "$OUT/requirement.bin"
  xxd -p "$OUT/requirement.bin" | tr -d '\n'
}

row() { sudo sqlite3 "$TCC" "SELECT client, auth_value, length(csreq) FROM access WHERE service='kTCCServiceAccessibility' AND client='$1';"; }

# One right for one signed app. The notice that macOS sends beside a real grant is sent by hand, because a row that is
# written into the file sends none. Taking the right away again (delete) goes through macOS itself.
grant() { # id, hex, service
  if [[ ! "$2" =~ ^[0-9a-f]{40,}$ ]]; then echo "::error::The signature of $1 gave no requirement."; exit 1; fi
  sudo sqlite3 "$TCC" "INSERT OR REPLACE INTO access
    (service, client, client_type, auth_value, auth_reason, auth_version, csreq, indirect_object_identifier, flags, last_modified)
    VALUES ('${3:-kTCCServiceAccessibility}', '$1', 0, 2, 3, 1, X'$2', 'UNUSED', 0, $(date +%s));"
  sudo killall tccd 2>/dev/null || true
  notifyutil -p com.apple.tcc.access.changed || true
}

revoke() { # id, how
  if [[ "$2" == switch ]]; then
    # The nearest thing to the switch in System Settings without its window: the row stays and says no.
    sudo sqlite3 "$TCC" "UPDATE access SET auth_value=0 WHERE service='kTCCServiceAccessibility' AND client='$1';"
    sudo killall tccd 2>/dev/null || true
    notifyutil -p com.apple.tcc.access.changed || true
    return
  fi
  # As Permissions.swift does it, and as the minus button does: tccd deletes the row itself and sends its own notice.
  tccutil reset Accessibility "$1" || sudo tccutil reset Accessibility "$1"
}

METER_PID=
HOLD_PID=
stop_all() {
  if [[ -n "$HOLD_PID" ]]; then kill -9 "$HOLD_PID" 2>/dev/null || true; fi
  if [[ -n "$METER_PID" ]]; then kill -9 "$METER_PID" 2>/dev/null || true; fi
  pkill -9 -x TapHolder 2>/dev/null || true
  pkill -9 -x VectorComputer 2>/dev/null || true
  pkill -9 -f Vector.app/Contents/MacOS/VectorComputerCaller 2>/dev/null || true
}
trap stop_all EXIT

# free 3 s, denied 3 s, granted 4 s, restarted 3 s, begun 4 s, revoked 7 s, again 4 s, ended 5 s. Every program also ends
# itself after 60 s. A process that ran before the right was given goes on without it, so a new one takes its place.
# begun is a task that starts after the right was given; again is a task that starts after it was taken away.
measure() { # run, id, requirement, delete|switch, command...
  local run=$1 id=$2 hex=$3 how=$4 log
  log="$OUT/$run.holder.jsonl"
  shift 4
  sudo sqlite3 "$TCC" "DELETE FROM access WHERE service='kTCCServiceAccessibility' AND client='$id';"
  sudo killall tccd 2>/dev/null || true
  : > "$OUT/$run.phases.jsonl"
  "$LAB" meter 60 "$OUT/$run.meter.jsonl" &
  METER_PID=$!
  phase "$run" free
  sleep 3
  if ! kill -0 "$METER_PID" 2>/dev/null; then echo "::error::The meter may not listen on this image."; exit 3; fi
  "$@" &
  HOLD_PID=$!
  phase "$run" denied
  sleep 3
  phase "$run" granted
  grant "$id" "$hex"
  if [[ -n "$PROBE" ]]; then
    sleep 1; printf '{"at":%s,"probe":%s}\n' "$(stamp)" "$("$PROBE" --probe --json || echo null)" >> "$OUT/$run.probes.jsonl"
    sleep 3; printf '{"at":%s,"probe":%s}\n' "$(stamp)" "$("$PROBE" --probe --json || echo null)" >> "$OUT/$run.probes.jsonl"
  else
    sleep 4
  fi
  row "$id"
  kill -9 "$HOLD_PID" 2>/dev/null || true
  pkill -9 -x VectorComputer 2>/dev/null || true
  mv "$log" "$OUT/$run.first.jsonl"
  "$@" &
  HOLD_PID=$!
  phase "$run" restarted
  sleep 3
  phase "$run" begun
  kill -USR2 "$HOLD_PID" 2>/dev/null || true
  sleep 4
  phase "$run" revoked
  revoke "$id" "$how"
  sleep 7
  row "$id"
  phase "$run" again
  kill -USR2 "$HOLD_PID" 2>/dev/null || true
  sleep 4
  kill -9 "$HOLD_PID" 2>/dev/null || true
  pkill -9 -x VectorComputer 2>/dev/null || true
  phase "$run" ended
  sleep 5
  stop_all
  wait 2>/dev/null || true
  HOLD_PID=
  METER_PID=
}
PROBE=

case "${1:-}" in
facts)
  sw_vers
  uname -m
  xcodebuild -version || true
  csrutil status || true
  launchctl managername
  sudo sqlite3 "$TCC" ".schema access"
  sudo sqlite3 "$TCC" "SELECT service, client, auth_value FROM access WHERE service IN ('kTCCServiceAccessibility','kTCCServicePostEvent','kTCCServiceListenEvent');"
  ;;
build)
  mkdir -p "$HOLDER/Contents/MacOS"
  xcrun --sdk macosx swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos14.0" "$HERE/TapLab.swift" \
    -framework ApplicationServices -o "$LAB"
  cp "$LAB" "$HOLDER/Contents/MacOS/TapHolder"
  cat > "$HOLDER/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$HOLDER_ID</string>
<key>CFBundleExecutable</key><string>TapHolder</string>
<key>CFBundleName</key><string>TapHolder</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
  codesign --force --sign - --options runtime --timestamp=none --identifier "$HOLDER_ID" "$HOLDER"
  codesign --verify --strict "$HOLDER"
  "$LSREGISTER" -f "$HOLDER"
  heard=$("$LAB" press key || true)
  if [[ "$heard" != "down up" ]]; then echo "::error::This Mac does not hear its own keys ($heard), so nothing can be measured here."; exit 3; fi
  ;;
lab) # mode, delete|switch
  measure "lab-$2-$3" "$HOLDER_ID" "$(requirement "$HOLDER")" "$3" \
    "$LAB" launch "$HOLDER/Contents/MacOS/TapHolder" hold "$2" 60 "$OUT/lab-$2-$3.holder.jsonl"
  ;;
helper) # name, folder with VectorComputer.app and tests/VectorComputerCaller, idle|session|detect|control|privileged, delete|switch
  app="$OUT/$2/Vector.app"
  if [[ ! -d "$app" ]]; then
    mkdir -p "$app/Contents/MacOS" "$app/Contents/Helpers"
    cp -Rp "$3/VectorComputer.app" "$app/Contents/Helpers/"
    cp "$3/tests/VectorComputerCaller" "$app/Contents/MacOS/"
    chmod 755 "$app/Contents/MacOS/VectorComputerCaller"
    id=$(/usr/libexec/PlistBuddy -c "Print CFBundleIdentifier" "$app/Contents/Helpers/VectorComputer.app/Contents/Info.plist")
    printf '%s\n' '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>'"${id%.computer}"'</string><key>CFBundleExecutable</key><string>VectorComputerCaller</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>' > "$app/Contents/Info.plist"
    codesign --force --sign - --options runtime --timestamp=none --identifier "${id%.computer}" "$app"
    codesign --verify --strict "$app"
  fi
  helper="$app/Contents/Helpers/VectorComputer.app"
  id=$(/usr/libexec/PlistBuddy -c "Print CFBundleIdentifier" "$helper/Contents/Info.plist")
  "$LSREGISTER" -f "$app" "$helper"
  hex=$(requirement "$helper")
  if [[ "$4" == privileged ]]; then
    # The checks of the helper itself that need real rights: its own clicks, Escape, the chord and what it lets go of.
    target="$3/tests/VectorComputerTestTarget.app"
    for service in kTCCServiceAccessibility kTCCServicePostEvent kTCCServiceScreenCapture; do
      grant "$id" "$hex" "$service"
      grant ai.vector.computer.test-target "$(requirement "$target")" "$service"
    done
    "$app/Contents/MacOS/VectorComputerCaller" --probe --json
    for turn in 1 2 3; do
      sleep 2
      "$app/Contents/MacOS/VectorComputerCaller" --self-test=privileged --target "$target" > "$OUT/$2.privileged-$turn.json" || true
    done
    tccutil reset All "$id" || true
    exit 0
  fi
  if [[ "$4" == detect || "$4" == control ]]; then
    # Without any input beside it: how long a task waits for the proof that its tap works, or whether a hand stops it.
    # The first task comes right after the hello, so three starts also show whether a young helper bears that.
    grant "$id" "$hex"
    sleep 1
    for start in 1 2 3 4 5; do
      node "$HERE/serve.mjs" "$app/Contents/MacOS/VectorComputerCaller" "$4" "$OUT/$2-$start.$4.jsonl" "$LAB"
      cat "$OUT/$2-$start.$4.jsonl"
      if grep -q '"event":"closed","code":[1-9]' "$OUT/$2-$start.$4.jsonl"; then
        log show --last 1m --style compact --predicate 'process == "VectorComputer" OR eventMessage CONTAINS "VectorComputer"' | tail -80 || true
      fi
      if [[ "$4" == control ]]; then break; fi
    done
    exit 0
  fi
  # The second half of the report: a grant that belongs to an older build stands in the list, switched on, and counts for nothing.
  grant "$id" "$(requirement "$HOLDER")"
  echo "$2: a grant of another build under the same name:"
  row "$id"
  "$app/Contents/MacOS/VectorComputerCaller" --probe --json | tee "$OUT/$2.stale.json" || true
  grant "$id" "$hex"
  echo "$2: a grant of this build:"
  "$app/Contents/MacOS/VectorComputerCaller" --probe --json | tee "$OUT/$2.fresh.json" || true
  PROBE="$app/Contents/MacOS/VectorComputerCaller"
  run="$2-$4-${5:-delete}"
  measure "$run" "$id" "$hex" "${5:-delete}" \
    node "$HERE/serve.mjs" "$app/Contents/MacOS/VectorComputerCaller" "$4" "$OUT/$run.holder.jsonl"
  ;;
*)
  echo "facts | build | lab <helper|bare|listen|guarded|notice|stuck> <delete|switch> | helper <name> <folder> <idle|session|detect|control|privileged> [delete|switch]" >&2
  exit 2
  ;;
esac
