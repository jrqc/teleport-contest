// tools/p2/homemap-preload.mjs: loaded with `node --import` by tools/p2/record.mjs on
// macOS. The kit's scripts/record-session.mjs writes .nethackrc into the directory of a
// segment's configfile_path (/home/rodney), and macOS reserves /home for its automounter.
// Paths under /home are redirected to $P2_HOME_REAL for the script's own file calls;
// NetHack gets the same mapping from tools/recorder-env/homemap.c. Nothing the game
// shows changes: it still reads and prints /home/rodney/.nethackrc.
import fs from 'node:fs';

const real = process.env.P2_HOME_REAL;
const map = (p) => (typeof p === 'string' && (p === '/home' || p.startsWith('/home/')) ? real + p.slice('/home'.length) : p);
if (real) {
    for (const name of ['mkdir', 'writeFile', 'readFile', 'stat', 'unlink', 'rm', 'access']) {
        const f = fs.promises[name];
        fs.promises[name] = (p, ...rest) => f(map(p), ...rest);
    }
}
