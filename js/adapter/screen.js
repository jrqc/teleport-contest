// js/adapter/screen.js: the observation's screen, from the tty port's capture.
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

/** The observation's attr bits. */
const INVERSE = 1, BOLD = 2, UNDERLINE = 4;

/** Select Graphic Rendition parameters (ECMA-48) the recordings use. */
const SGR = {
    RESET: 0, BOLD: 1, UNDERLINE: 4, INVERSE: 7, NOT_BOLD: 22, NOT_UNDERLINE: 24, NOT_INVERSE: 27,
    FOREGROUND: 30, DEFAULT_FOREGROUND: 39, BRIGHT_FOREGROUND: 90,
};
const SHIFT_OUT = '\x0e', SHIFT_IN = '\x0f', ESCAPE = '\x1b';

/** After the SGR parameters `parameters` ("1;31"), the new [color, attr]. */
function selectRendition(parameters, color, attr) {
    for (const parameter of (parameters || '0').split(';')) {
        const code = Number(parameter || 0);
        if (code === SGR.RESET) { color = 'default'; attr = 0; }
        else if (code === SGR.INVERSE) attr |= INVERSE;
        else if (code === SGR.BOLD) attr |= BOLD;
        else if (code === SGR.UNDERLINE) attr |= UNDERLINE;
        else if (code === SGR.NOT_INVERSE) attr &= ~INVERSE;
        else if (code === SGR.NOT_BOLD) attr &= ~BOLD;
        else if (code === SGR.NOT_UNDERLINE) attr &= ~UNDERLINE;
        else if (code === SGR.DEFAULT_FOREGROUND) color = 'default';
        else if (code >= SGR.FOREGROUND && code < SGR.FOREGROUND + 8) color = code - SGR.FOREGROUND;
        else if (code >= SGR.BRIGHT_FOREGROUND && code < SGR.BRIGHT_FOREGROUND + 8) color = code - SGR.BRIGHT_FOREGROUND + 8;
    }
    return [color, attr];
}

/** The capture text and cursor of one marker -> { cells, cursor }. */
export function decodeScreen(text, cursorColumn, cursorRow) {
    const cells = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => ({ ch: ' ', color: 'default', attr: 0 })));
    let row = 0, column = 0, color = 'default', attr = 0, lineDrawing = false;
    for (let i = 0; i < text.length; i++) {
        const character = text[i];
        if (character === '\n') { row++; column = 0; continue; }
        if (character === SHIFT_OUT || character === SHIFT_IN) { lineDrawing = character === SHIFT_OUT; continue; }
        if (character === ESCAPE && text[i + 1] === '[') {
            const sequence = /^\x1b\[([0-9;]*)([A-Za-z])/.exec(text.slice(i, i + 16));
            if (sequence && sequence[2] === 'm') [color, attr] = selectRendition(sequence[1], color, attr);
            if (sequence && sequence[2] === 'C') column += Number(sequence[1] || 1);   // cursor forward (recordings write blank runs so)
            if (sequence) { i += sequence[0].length - 1; continue; }
        }
        if (row < ROWS && column < COLS) cells[row][column] = { ch: (lineDrawing && DEC[character]) || character, color, attr };
        column++;
    }
    return { cells, cursor: { row: cursorRow, col: cursorColumn, visible: true } };
}

/** A packed cell's color 'default'; colors 0..255 are themselves. Below the color, the attr bits. */
const PACKED_DEFAULT = 256, ATTR_SHIFT = 3, ATTR_MASK = 7;

/**
 * A screen kept compactly, as the undo history keeps one at every point (1,920 cell objects
 * take about 100 KiB; this about 8): the characters as one string (decodeScreen gives each cell
 * one UTF-16 unit), each cell's color and attr in one number.
 */
export function packScreen({ cells, cursor }) {
    const chars = cells.map((row) => row.map((cell) => cell.ch).join('')).join('');
    const looks = new Uint16Array(ROWS * COLS);
    cells.forEach((row, r) => row.forEach(({ color, attr }, c) => {
        looks[r * COLS + c] = (color === 'default' ? PACKED_DEFAULT : color) << ATTR_SHIFT | attr;
    }));
    return { chars, looks, cursor: { ...cursor } };
}

/** A packed screen's cells, as a new observation's own. */
export function unpackScreen({ chars, looks, cursor }) {
    const cells = Array.from({ length: ROWS }, (_, r) => Array.from({ length: COLS }, (_, c) => {
        const look = looks[r * COLS + c], color = look >> ATTR_SHIFT;
        return { ch: chars[r * COLS + c], color: color === PACKED_DEFAULT ? 'default' : color, attr: look & ATTR_MASK };
    }));
    return { cells, cursor: { ...cursor } };
}
