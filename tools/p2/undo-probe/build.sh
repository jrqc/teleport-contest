#!/bin/bash
# tools/p2/undo-probe/build.sh: an engine with the Stage 1.4 undo timing probe.
# probe.patch adds probe_capture / probe_free (save.c) and probe_restore (restore.c)
# to a copy of the recorder's two files; the transpiler reads them through a clang
# VFS overlay (nethack-c/recorder/ is never modified) and emits only save.js and
# restore.js into a copy of js/ (a subset transpile rewrites the program-wide
# constant modules, so only those two files are kept).
# Usage: bash tools/p2/undo-probe/build.sh OUTDIR   (then: node tools/p2/undo-probe/timing.mjs OUTDIR/js ...)
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
OUT=$(mkdir -p "$1" && cd "$1" && pwd)
REC=$ROOT/nethack-c/recorder
rm -rf "$OUT/src" "$OUT/js" "$OUT/emit" && mkdir -p "$OUT/src" "$OUT/emit"
cp "$REC/src/save.c" "$REC/src/restore.c" "$OUT/src/"
(cd "$OUT" && patch -s -p1 < "$ROOT/tools/p2/undo-probe/probe.patch")
cat > "$OUT/overlay.json" <<EOF
{"version":0,"use-external-names":false,"roots":[
 {"type":"file","name":"$REC/src/save.c","external-contents":"$OUT/src/save.c"},
 {"type":"file","name":"$REC/src/restore.c","external-contents":"$OUT/src/restore.c"}]}
EOF
cd "$ROOT"
NH_CLANG_EXTRA_ARGS="[\"-ivfsoverlay\",\"$OUT/overlay.json\"]" node transpiler/emit/run.mjs --out "$OUT/emit/nh" save.c restore.c > /dev/null
cp -R js "$OUT/js"
cp "$OUT/emit/nh/save.js" "$OUT/emit/nh/restore.js" "$OUT/js/nh/"
grep -c "^export async function probe_" "$OUT/js/nh/save.js" "$OUT/js/nh/restore.js"
