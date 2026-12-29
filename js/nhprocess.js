// js/nhprocess.js: one run of the recorder's NetHack process over the
// transpiled build (method/design.md 8.3). Hand-written glue, shared by
// js/jsmain.js (runSegment: scripted keys, screens and RNG collected as the
// recorder collects them) and js/allmain.js (interactive play).
//
// bootProcess resets all module state, installs the recorder's environment,
// mounts the game data and the user's files, and starts
// main("nethack", "-u", name). Output reaches the caller as the in-band
// OSC 7777 markers the patched tty port writes to stdout at every input
// boundary (NOMUX_MARKERS=1) and, if asked, the NETHACK_RNGLOG lines.
import * as $c from './crt/index.js';
import { game as gstate } from './gstate.js';
import { vfsReadFile, vfsWriteFile } from './storage.js';
import { $initAll } from './nh/index.js';
import { main } from './nh/unixmain.js';
import { files as dataFiles, dirs as dataDirs } from './data/index.js';

// The Phase 2 recording machine (scripts/record-session.mjs recordSegment, phase2/README.md
// "Launch config"): the options file is config.configfile_path (default below; the recorder
// honors an absolute path ending in /.nethackrc) and HOME is its directory; TZ is the
// fixed-offset zone of config.tzOffset (0 when omitted); USER, LOGNAME and the login
// account are config.unix_username, and without it there is none: no USER or LOGNAME, no
// login, an unnamed passwd entry, so only '*' matches a sysconf list ("no account matches
// any list except *"). The sysconf's
// GREPPATH (PANICTRACE builds check that it exists) is there.
export const CONFIGFILE = '/home/rodney/.nethackrc';
export const HOME = '/home/rodney';
const SYSTEM_FILES = [['/usr/bin', 'grep']];
export const HACKDIR = '/Users/davidbau/git/mazesofmenace/teleport/nethack-c/recorder/install/games/lib/nethackdir';
const RNGLOG = '/dev/nethack-rnglog';

function parseNethackrcName(rc) {
    if (!rc) return null;
    for (const rawLine of rc.split('\n')) {
        const line = rawLine.trim();
        const upper = line.toUpperCase();
        if (!(upper.startsWith('OPTIONS=') || upper.startsWith('OPTIONS ='))) continue;
        for (const opt of line.slice(line.indexOf('=') + 1).split(',')) {
            const t = opt.trim();
            if (t.toLowerCase().startsWith('name:')) return t.slice('name:'.length).trim();
        }
    }
    return null;
}

// ---------- screen encoding: record-session.mjs encodeScreenAnsiRle(payloadToLines(p)) ----------
// Source: the kit's scripts/record-session.mjs, which encodes every reference recording:
// compressAnsiLine() (a run of 5 or more spaces becomes ESC[nC, a cursor move) and
// encodeScreenAnsiRle() (trailing spaces stripped, trailing empty rows dropped), both ported
// there from run_session.py. Not the C: the tty capture (nethack-c patch 006) writes every
// cell. The observations (js/adapter/game.js) use this encoding for that reason (decision D34).
function compressAnsiLine(line) {
    let out = '', i = 0;
    while (i < line.length) {
        if (line[i] === ' ') {
            const start = i;
            while (i < line.length && line[i] === ' ') i++;
            const run = i - start;
            out += run >= 5 ? `\x1b[${run}C` : ' '.repeat(run);
        } else out += line[i++];
    }
    return out;
}
export function encodeScreen(payload) {
    const lines = payload.split('\n');
    while (lines.length < 24) lines.push('');
    const compressed = lines.slice(0, 24).map((l) => compressAnsiLine(l.replace(/ +$/u, '')));
    while (compressed.length && compressed[compressed.length - 1] === '') compressed.pop();
    return compressed.join('\n');
}

/**
 * Incremental parser for ESC ] 7777 ; KIND=k;SEQ=n;ANIM=a;CX=x;CY=y;LEN=L BEL <L bytes>.
 * The C writes its output a byte at a time (fputc), so the bytes not parsed yet are kept in a
 * buffer that grows by doubling, and a marker waiting for its payload is parsed again only
 * once all of it has come (copying the whole pending output for each byte made every screen
 * cost time quadratic in its length).
 */
class MarkerParser {
    constructor(onMarker) {
        this.onMarker = onMarker; this.dec = new TextDecoder('utf-8');
        this.store = new Uint8Array(4096);
        this.begin = 0; this.end = 0;   // the bytes not parsed yet: store[begin, end)
        this.needed = 0;                // how many of them the marker at begin needs, or 0
    }
    get buf() { return this.store.subarray(this.begin, this.end); }
    push(bytes) {
        this.append(bytes);
        if (this.end - this.begin < this.needed) return;
        this.needed = 0;
        for (;;) {
            const start = this.find();
            if (start < 0) { this.begin = Math.max(this.begin, this.end - 7); return; }
            const bel = this.buf.indexOf(7, start);
            if (bel < 0) { this.begin += start; return; }
            const header = String.fromCharCode(...this.buf.subarray(start + 7, bel));
            const m = {};
            for (const kv of header.split(';')) { const [k, v] = kv.split('='); m[k] = v; }
            const len = Number(m.LEN);
            if (this.buf.length < bel + 1 + len) { this.begin += start; this.needed = bel + 1 + len - start; return; }
            const payload = this.dec.decode(this.buf.subarray(bel + 1, bel + 1 + len));
            this.begin += bel + 1 + len;
            this.onMarker({ kind: m.KIND, seq: Number(m.SEQ), cx: Number(m.CX), cy: Number(m.CY), payload });
        }
    }
    append(bytes) {
        const pending = this.end - this.begin;
        if (this.end + bytes.length > this.store.length) {
            const store = pending + bytes.length > this.store.length / 2 ? new Uint8Array(2 * (pending + bytes.length)) : this.store;
            store.set(this.store.subarray(this.begin, this.end));
            this.store = store; this.begin = 0; this.end = pending;
        }
        this.store.set(bytes, this.end);
        this.end += bytes.length;
    }
    find() {
        const b = this.buf;
        for (let i = 0; i + 6 < b.length; i++) {
            if (b[i] === 0x1b && b[i + 1] === 0x5d && b[i + 2] === 0x37 && b[i + 3] === 0x37 && b[i + 4] === 0x37 && b[i + 5] === 0x37 && b[i + 6] === 0x3b) return i;
        }
        return -1;
    }
}

/** RNG log lines -> onCall(entry without the caller tag, full entry). */
function rngLineSink(onCall) {
    let text = '';
    const sink = (bytes) => {
        text += String.fromCharCode(...bytes);
        let nl;
        while ((nl = text.indexOf('\n')) >= 0) {
            const line = text.slice(0, nl).trimEnd();
            text = text.slice(nl + 1);
            if (!line || '<>^'.includes(line[0])) continue;
            const sp = line.indexOf(' ');
            if (sp < 0) continue;
            const rest = line.slice(sp + 1).replace(' = ', '=');
            const at = rest.indexOf(' @ ');
            onCall(at >= 0 ? rest.slice(0, at) : rest, rest);
        }
    };
    sink.flush = () => { if (text) sink(Uint8Array.of(10)); };
    return sink;
}

/** A string's UTF-8 bytes, as a string of one character per byte (the runtime's C strings). */
function utf8Bytes(text) {
    let out = '';
    for (const b of new TextEncoder().encode(text)) out += String.fromCharCode(b);
    return out;
}

/** A game data file's text as the build installs it, one character per byte. */
export function dataFile(name) {
    const entry = dataFiles.find(([file]) => file === name);
    const bytes = typeof entry[1] === 'function' ? entry[1]() : entry[1];
    let text = '';
    for (const b of bytes) text += String.fromCharCode(b);
    return text;
}

/** Whether the build installs a game data file of that name. */
export const hasDataFile = (name) => dataFiles.some(([file]) => file === name);

/**
 * Replaces or adds a game data file (text of one character per byte) for the current game:
 * the next bootProcess mounts the build's files again. (An extension module's dungeon.lua.)
 */
export function replaceDataFile(name, text) {
    $c.mountData(HACKDIR, [[name, Uint8Array.from(text, (c) => c.charCodeAt(0))]]);
}

/** The recorder's TZ for tzOffset (record-session.mjs segmentTimezone). */
function zoneName(tzOffset) {
    const h = tzOffset / 60;
    return h === 0 ? 'Etc/UTC' : `Etc/GMT${h > 0 ? '+' : '-'}${Math.abs(h)}`;
}

/**
 * Start one process. opts: { seed, datetime, tzOffset, nethackrc, configfile_path,
 * unix_username, storage, keys (string),
 * readKey (async () => code, once keys run out), onMarker(m), onRng(call, full) or null,
 * onStarve }. Returns { done: Promise<{ status } | { error }>, flush() }.
 */
export function bootProcess(opts) {
    const parser = new MarkerParser(opts.onMarker);
    const rng = opts.onRng ? rngLineSink(opts.onRng) : null;

    // ---- a fresh process ----
    gstate.mockStorage = opts.storage || null;
    // The recorder creates the score files before each segment (record-session.mjs
    // ensureScorefiles: open for append, so a missing file is created empty and an
    // existing one is kept). Storage is fresh per session, as the recorder's first
    // segment clears them (clearStaleState).
    for (const f of ['record', 'logfile', 'xlogfile']) if (vfsReadFile(`${HACKDIR}/${f}`) === null) vfsWriteFile(`${HACKDIR}/${f}`, '');
    $c.resetHandles();
    $c.resetStdio();
    $c.resetFs();
    $c.mountData(HACKDIR, dataFiles);
    for (const d of dataDirs) $c.mountData(`${HACKDIR}/${d}`, []);
    // the launch config's text reaches the C as its UTF-8 bytes, as Node gives the recorder
    // its options file, arguments and environment (a non-ASCII player name is two or more bytes)
    const rc = /^\/(.*\/)?\.nethackrc$/.test(opts.configfile_path ?? '') ? utf8Bytes(opts.configfile_path) : CONFIGFILE;
    const home = rc.slice(0, rc.lastIndexOf('/')) || '/';
    const login = opts.unix_username === undefined || opts.unix_username === null ? null : utf8Bytes(opts.unix_username);
    const tzOffset = opts.tzOffset ?? 0;
    $c.mountData(home, []);
    for (const [dir, name] of SYSTEM_FILES) $c.mountData(dir, [[name, new Uint8Array(0)]]);
    if (rng) $c.mountDevice(RNGLOG, rng);
    $c.putFile(rc, utf8Bytes(opts.nethackrc || ''));
    $c.setZone(tzOffset);
    const env = {
        HOME: home, TERM: 'xterm-256color', TZ: zoneName(tzOffset), ...(login !== null ? { USER: login, LOGNAME: login } : {}),
        NETHACKDIR: HACKDIR, HACKDIR, NETHACK_NO_DELAY: '1',
        NETHACK_SEED: String(opts.seed ?? 0), NETHACK_FIXED_DATETIME: opts.datetime || '20000110090000',
        ...(rng ? { NETHACK_RNGLOG: RNGLOG } : {}), NOMUX_MARKERS: '1', NETHACK_RAW_KEYS: '1',
    };
    $c.resetProcess({ env, login, keys: opts.keys || '', cwd: home, onStarve: opts.onStarve || null, readKey: opts.readKey || null });
    $c.setSink($c.stdout, (b) => parser.push(b));
    $c.setSink($c.stderr, null);
    $initAll();

    const name = utf8Bytes(parseNethackrcName(opts.nethackrc) ?? '');
    const args = [`${HACKDIR}/nethack`, '-u', name];
    const argv = new $c.Ptr([...args.map((s) => $c.lit(s)), null], 0);
    const done = main(args.length, argv).then(
        (status) => ({ status }),
        (e) => (e instanceof $c.ProcessExit ? { status: e.status } : { error: e }));
    return { done, flush: () => { if (rng) rng.flush(); } };
}
