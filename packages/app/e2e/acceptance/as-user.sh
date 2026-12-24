#!/bin/bash
# Runs a command as an ordinary user when this shell is root's, as it is in a cloud container. From packages/app:
#
#   e2e/acceptance/as-user.sh bun run test:acceptance quality/vectorscope-local.spec.ts
#
# VectorScope's private Git verifier refuses a root process (core/src/read-only-git.ts), and it wants the system's
# Python 3.12 at /usr/bin/python3 (core/src/directory-identity.ts). Both rules stay as they are here: the command gets
# another user and, in a mount namespace of its own, the link Ubuntu 24.04 ships. Nothing outside it changes, and for
# any user but root this only runs the command.
set -euo pipefail
if [ "$(id -u)" != 0 ]; then exec "$@"; fi

cd "$(dirname "$0")/../.."
app=$PWD
cd "$OLDPWD"

# What a run writes in the checkout. Git ignores all of it, and root can still write there after this.
written=("$app"/e2e/{test-results,playwright-report} "$app"/node_modules/{.vite-acceptance,.vite-temp})
mkdir -p "${written[@]}"
chown -R 65534:65534 "${written[@]}"

exec unshare --mount bash -c '
  set -euo pipefail
  mount -t tmpfs -o mode=755 tmpfs /mnt
  mkdir /mnt/bin /mnt/alternatives
  install -d -o 65534 -g 65534 /mnt/home
  # Bun usually sits in the home folder of root, which no other user can open.
  touch /mnt/bin/bun
  mount --bind "$(readlink -f "$(command -v bun)")" /mnt/bin/bun
  if [ -x /usr/bin/python3.12 ] && [ "$(readlink -f /usr/bin/python3)" != /usr/bin/python3.12 ]; then
    cp -a /etc/alternatives/. /mnt/alternatives/
    ln -sfn /usr/bin/python3.12 /mnt/alternatives/python3
    mount --bind /mnt/alternatives /etc/alternatives
  fi
  exec env HOME=/mnt/home PATH="/mnt/bin:$PATH" setpriv --reuid=65534 --regid=65534 --clear-groups "$@"
' _ "$@"
