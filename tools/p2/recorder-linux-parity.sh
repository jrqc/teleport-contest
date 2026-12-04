#!/bin/bash
# tools/p2/recorder-linux-parity.sh: make a recorder built on macOS show what the judge's
# Linux-built recorder shows (decision D37). Run it after `bash nethack-c/build-recorder.sh`,
# before recording sessions or transpiling (both read nethack-c/recorder).
#
# The judge records on Linux (phase2/README.md, "Judge workers use Linux"); the kit example's
# #version page reads "strong PRNG seed from /dev/urandom", so its reference recorder was
# built there. build-recorder.sh picks its hints by host (linux-minimal or our macosx-minimal),
# and include/unixconf.h then names the seed device by host: /dev/urandom under LINUX,
# /dev/random under MACOS. That string is the one host difference a recording shows: makedefs
# writes it into the options file, which #version and the help menu print. (The other
# host-dependent code prints nothing in a recording: the seed device itself is never read,
# because patch 001 pins the seed; checked 2026-12-04, method/decisions.md D37.)
#
# The edit is to the build tree, which build-recorder.sh makes afresh (and gitignores), so it
# is made again after every recorder build; on Linux there is nothing to do.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
RECORDER="$ROOT/nethack-c/recorder"
[ "$(uname -s)" = Darwin ] || { echo "not macOS: the recorder already matches Linux"; exit 0; }

HEADER="$RECORDER/include/unixconf.h"
if ! grep -q '#  define DEV_RANDOM "/dev/urandom" /\* Teleport: as the Linux reference build \*/' "$HEADER"; then
    perl -0pi -e 's|(# if defined\(BSD\) \|\| defined\(MACOS\)\n#  define DEV_RANDOM )"/dev/random"|$1"/dev/urandom" /* Teleport: as the Linux reference build */|' "$HEADER"
    grep -q '#  define DEV_RANDOM "/dev/urandom" /\* Teleport' "$HEADER" || { echo "[FAIL] DEV_RANDOM not found in $HEADER" >&2; exit 1; }
fi

# Rebuild and reinstall as build-recorder.sh does (same flags, same pinned build date). make
# install makes the game directory afresh, so the sysconf build-recorder.sh edited is kept
# outside it and put back.
cd "$RECORDER"
SYSCONF="$RECORDER/install/games/lib/nethackdir/sysconf"
cp "$SYSCONF" "$RECORDER/sysconf.keep"
export SOURCE_DATE_EPOCH="${TELEPORT_BUILD_EPOCH:-1777723200}"
make -j"$(sysctl -n hw.ncpu)" SYSCFLAGS=-DLUA_USE_MACOSX >/dev/null
make install >/dev/null
mv "$RECORDER/sysconf.keep" "$SYSCONF"
grep -q 'from /dev/urandom' "$RECORDER/install/games/lib/nethackdir/options" || { echo "[FAIL] the installed options file does not name /dev/urandom" >&2; exit 1; }
echo "[ok] recorder rebuilt with the Linux seed device name"
