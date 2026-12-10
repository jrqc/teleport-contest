// js/crt/loader.js: imports an ES module tree held in memory. Hand-written runtime.
//
// An extension module arrives as text (phase2/extensions/API.md, "Module identity and
// loading"): `files` maps each path of its tree to the file's text. Nothing may be written to
// disk, so each file is imported from a data: URL (phase2/README.md suggests it: it works in
// browsers and in Node, with no module hooks). A data: URL has no directory, so a relative
// import inside it cannot resolve: before a file becomes a URL, each relative specifier in it
// is replaced by the URL of the file it names. The files are therefore turned into URLs
// leaves first, and an import cycle cannot be loaded this way: it is refused.
//
// The same text gives the same URL, and the engine imports a URL once per process, so
// sessions one after another share a module's instance. A module's game state is its
// api.state (each game has its own); what a module computes once at its top level (Quendor's
// table of maze matchings) is shared.

/** A file of the tree imports something outside it; `rule` says what. */
export class TreeRefused extends Error {}

// One token of code, matched in place (sticky): white space, a comment, a quoted string, a
// word (a name, a keyword or a number), or any other single character.
const TOKEN = /(\s+|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:[^'\\\n]|\\[\s\S])*'|"(?:[^"\\\n]|\\[\s\S])*")|([\w$]+)|([\s\S])/y;
// a template literal's text up to its end or to a ${
const TEMPLATE_TEXT = /(?:[^`\\$]|\\[\s\S]|\$(?!\{))*/y;
// a regular expression literal after its opening /, with its flags
const REGEX_BODY = /(?:[^\\\/\[\n]|\\.|\[(?:[^\\\]\n]|\\.)*\])*\/[a-z]*/y;
const KEYWORDS_BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
    'throw', 'case', 'do', 'else', 'yield', 'await']);

/**
 * The import specifiers of one file: [{ start, end, value }], each the position of a string
 * literal (quotes included) that names a module, in `import ... from '...'`,
 * `export ... from '...'`, `import '...'` or `import('...')`. Comments, strings, template
 * literals and regular expressions are skipped, so a specifier written inside them is not
 * one. A `/` starts a regular expression unless it follows a value (a name, a literal, or a
 * closing bracket), where it divides.
 */
export function specifiers(text) {
    const found = [];
    let i = 0;
    let last = '', beforeLast = '';   // the two latest tokens: a keyword, 'name', 'literal' or a character
    const token = (t) => { beforeLast = last; last = t; };
    const match = (pattern) => { pattern.lastIndex = i; const m = pattern.exec(text); i = pattern.lastIndex; return m; };
    const template = () => {   // after its opening `
        while (i < text.length) {
            match(TEMPLATE_TEXT);
            if (text[i] === '`') { i++; return; }
            if (text[i] === '\\' || i >= text.length) { i = text.length; return; }   // unterminated
            i += 2;   // ${
            code('}');
        }
    };
    // scans code until the closing `end` ('}' of a template's ${...}) or the end of the text
    const code = (end) => {
        let depth = 0;
        while (i < text.length) {
            const start = i;
            const [, space, quoted, word, c] = match(TOKEN);
            if (space) continue;
            if (quoted) {
                if (last === 'from' || last === 'import' || (last === '(' && beforeLast === 'import')) {
                    found.push({ start, end: i, value: quoted.slice(1, -1) });
                }
                token('literal');
            } else if (word) {
                token(word === 'from' || word === 'import' || KEYWORDS_BEFORE_REGEX.has(word) ? word : 'name');
            } else if (c === end && depth === 0) {
                return;
            } else if (c === '`') {
                template();
                token('literal');
            } else if (c === '/' && !['name', 'literal', ')', ']', '}'].includes(last)) {
                match(REGEX_BODY);
                token('literal');
            } else {
                if (c === '{' || c === '(' || c === '[') depth++;
                if (c === '}' || c === ')' || c === ']') depth--;
                token(c);
            }
        }
    };
    code(null);
    return found;
}

/** The tree path a relative specifier names from the file at `from`, or null if it leaves the tree. */
function resolve(from, specifier) {
    const parts = from.split('/').slice(0, -1);
    for (const part of specifier.split('/')) {
        if (part === '..') { if (!parts.length) return null; parts.pop(); }
        else if (part !== '.') parts.push(part);
    }
    return parts.join('/');
}

/**
 * Imports the file `entry` of the tree `files` ({ path: text }) and returns its namespace
 * object. Throws TreeRefused for an import that names no file of the tree, or an import cycle.
 */
export async function importTree(files, entry) {
    const urls = new Map();       // path -> its data: URL, once its imports are rewritten
    const visiting = new Set();   // the paths on the current import chain
    const urlOf = (path) => {
        if (urls.has(path)) return urls.get(path);
        if (visiting.has(path)) throw new TreeRefused(`${path} is part of an import cycle, which cannot be loaded from data: URLs`);
        visiting.add(path);
        const text = files[path];
        let rewritten = '', copied = 0;
        for (const { start, end, value } of specifiers(text)) {
            if (!value.startsWith('./') && !value.startsWith('../')) throw new TreeRefused(`${path} imports '${value}': a module imports only files of its own tree`);
            const target = resolve(path, value);
            if (target === null || !Object.hasOwn(files, target) || !target.endsWith('.mjs')) throw new TreeRefused(`${path} imports '${value}', which is no file of its tree`);
            rewritten += text.slice(copied, start) + JSON.stringify(urlOf(target));
            copied = end;
        }
        rewritten += text.slice(copied);
        visiting.delete(path);
        const url = `data:text/javascript;charset=utf-8,${encodeURIComponent(rewritten)}`;
        urls.set(path, url);
        return url;
    };
    return import(urlOf(entry));
}
