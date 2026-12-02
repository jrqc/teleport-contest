// js/phase2/screen.js: the observation's screen, from the tty port's capture.
//
// The patched tty port (nethack-c patch 006) keeps a 24x80 shadow of the terminal and, at each
// key wait and animation frame, writes it out as text: rows separated by '\n', SGR codes for
// colour and attributes, SO/SI around DEC line-drawing characters. scripts/record-session.mjs
// records it with blank runs as cursor moves (js/nhprocess.js encodeScreen). Here such text is
// read back the way a terminal shows it, into the cells of phase2/README.md "observation".

const ROWS = 24, COLS = 80;

// DEC Special Graphics (VT100): the character a terminal draws for each byte while SO is on.
const DEC = {
    '`': '◆', a: '▒', b: '␉', c: '␌', d: '␍', e: '␊', f: '°', g: '±',
    h: '␤', i: '␋', j: '┘', k: '┐', l: '┌', m: '└', n: '┼', o: '⎺',
    p: '⎻', q: '─', r: '⎼', s: '⎽', t: '├', u: '┤', v: '┴', w: '┬',
    x: '│', y: '≤', z: '≥', '{': 'π', '|': '≠', '}': '£', '~': '·',
};

/** SGR parameters -> the new { color, attr } (attr bits: 1 inverse, 2 bold, 4 underline). */
function sgr(params, color, attr) {
    for (const p of (params || '0').split(';')) {
        const n = Number(p || 0);
        if (n === 0) { color = 'default'; attr = 0; }
        else if (n === 7) attr |= 1;
        else if (n === 1) attr |= 2;
        else if (n === 4) attr |= 4;
        else if (n === 27) attr &= ~1;
        else if (n === 22) attr &= ~2;
        else if (n === 24) attr &= ~4;
        else if (n === 39) color = 'default';
        else if (n >= 30 && n <= 37) color = n - 30;
        else if (n >= 90 && n <= 97) color = n - 90 + 8;
    }
    return [color, attr];
}

/** The capture text and cursor of one marker -> { cells, cursor }. */
export function decodeScreen(text, cx, cy) {
    const cells = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => ({ ch: ' ', color: 'default', attr: 0 })));
    let row = 0, col = 0, color = 'default', attr = 0, dec = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === '\n') { row++; col = 0; continue; }
        if (ch === '\x0e' || ch === '\x0f') { dec = ch === '\x0e'; continue; }
        if (ch === '\x1b' && text[i + 1] === '[') {
            const m = /^\x1b\[([0-9;]*)([A-Za-z])/.exec(text.slice(i, i + 16));
            if (m && m[2] === 'm') [color, attr] = sgr(m[1], color, attr);
            if (m && m[2] === 'C') col += Number(m[1] || 1);   // cursor forward (recordings write blank runs so)
            if (m) { i += m[0].length - 1; continue; }
        }
        if (row < ROWS && col < COLS) cells[row][col] = { ch: (dec && DEC[ch]) || ch, color, attr };
        col++;
    }
    return { cells, cursor: { row: cy, col: cx, visible: true } };
}
