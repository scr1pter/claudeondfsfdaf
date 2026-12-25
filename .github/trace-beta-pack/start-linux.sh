#!/bin/bash
# Temporary (packing rehearsal): the packed Vector Beta on Linux, on a desktop that only exists in memory.
look="$1"; mkdir -p "$look"; exec > >(tee "$look/steps.txt") 2>&1
sudo apt-get update -qq; sudo apt-get install -y -qq xvfb imagemagick libfuse2t64 openbox gnome-keyring dbus-x11 libsecret-1-0 x11-utils >/dev/null 2>&1; which import convert Xvfb
Xvfb :77 -screen 0 1440x900x24 >/dev/null 2>&1 & sleep 2; export DISPLAY=:77; (openbox >/dev/null 2>&1 &)
app=packed/vector-desktop-1.99.120-linux-x86_64.AppImage; chmod +x "$app"
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
# A Linux desktop has a keyring, and Vector asks for one.
export XDG_CURRENT_DESKTOP=GNOME; eval "$(dbus-launch --sh-syntax)"; printf 'test' | gnome-keyring-daemon --unlock --components=secrets >/dev/null; sleep 2
("$app" > "$look/app.txt" 2>&1 &); sleep 45
import -window root "$look/linux-window.png"; convert "$look/linux-window.png" -quality 60 /tmp/w.jpg
xwininfo -root -tree 2>/dev/null | grep -i vector | head
find "$HOME/.config" "$HOME/.local" "$HOME/.cache" -maxdepth 3 -iname '*vector*'
log=$(ls -t "$HOME"/.config/ai.vector.app.beta/logs/*/main.log | head -1); grep -iE "updat|practice" "$log" | head -5; tail -3 "$look/app.txt" | cut -c1-200
[ -d "$HOME/.config/ai.vector.app.beta" ] && [ ! -e "$HOME/.config/ai.vector.app" ] && echo "OK its own data folder"
echo "PIC linux-window BEGIN"; base64 -w 4000 /tmp/w.jpg | sed 's/^/PIC linux-window /'
