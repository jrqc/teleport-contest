// js/adapter/extensions/modules.js: the configured extension modules, listed from their
// module.json files alone (phase2/extensions/API.md, "Module identity and loading").
//
// A launch config's jsModules is an array of records { id, entry, files }: `files` maps each
// file of a module tree to its text. Listing reads only each tree's module.json and runs none
// of its code. A record or module.json that breaks a rule refuses the whole launch, before
// character creation, with an error that names the module and the rule.

const MODULE_ID = /^[a-z][a-z0-9_-]{1,31}$/;
const PRINTABLE_ASCII = /^[ -~]*$/;
const MODULE_FIELDS = ['id', 'version', 'name', 'description', 'defaultEnabled', 'entry', 'replaces', 'adds'];
const REQUIRED_FIELDS = ['id', 'version', 'name', 'description', 'defaultEnabled', 'entry'];

/** The native dungeons a module may replace (API.md "Replaceable branches"). */
export const REPLACEABLE_BRANCHES = ['sokoban', 'mines', 'quest', 'ludios', 'gehennom', 'vlad', 'planes', 'tutorial'];
/** The ones this host supports: Sokoban, as the reference does. */
const SUPPORTED_BRANCHES = ['sokoban'];

export class ModuleRefused extends Error {
    constructor(module, rule) {
        super(`extension module ${module}: ${rule}`);
        this.name = 'ModuleRefused';
    }
}

/** A path inside a module tree: letters, digits, '.', '_', '-' and '/', ending in .mjs, relative, no '..'. */
export function isModulePath(path) {
    return typeof path === 'string' && /^[A-Za-z0-9._\-/]+\.mjs$/.test(path) && !path.startsWith('/')
        && path.split('/').every((part) => part !== '' && part !== '..');
}

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** One jsModules record: its module.json's listing, with the record's files. */
function listOne(record, index) {
    const label = isRecord(record) && typeof record.id === 'string' ? `'${record.id}'` : `#${index + 1}`;
    const refuse = (rule) => { throw new ModuleRefused(label, rule); };
    if (!isRecord(record) || Object.keys(record).sort().join() !== 'entry,files,id') refuse('a jsModules record has exactly the fields id, entry and files');
    const { files } = record;
    if (!isRecord(files)) refuse('files is an object of file texts');
    for (const [path, text] of Object.entries(files)) {
        if (path !== 'module.json' && !isModulePath(path)) refuse(`'${path}' is not a module-tree path (letters, digits, '.', '_', '-' and '/', ending in .mjs, relative, no '..')`);
        if (typeof text !== 'string') refuse(`the text of '${path}' is not a string`);
    }
    if (!('module.json' in files)) refuse('the tree has no module.json');
    let listing;
    try { listing = JSON.parse(files['module.json']); } catch { refuse('module.json is not JSON'); }
    if (!isRecord(listing)) refuse('module.json is not one object');
    const extra = Object.keys(listing).filter((key) => !MODULE_FIELDS.includes(key));
    if (extra.length) refuse(`module.json has a field that is not allowed: ${extra.join(', ')}`);
    const missing = REQUIRED_FIELDS.filter((key) => !(key in listing));
    if (missing.length) refuse(`module.json lacks ${missing.join(', ')}`);
    const { id, version, name, description, defaultEnabled, entry, replaces, adds } = listing;
    if (typeof id !== 'string' || !MODULE_ID.test(id)) refuse('id is 2 to 32 characters: a lowercase letter, then lowercase letters, digits, _ or -');
    if (id !== record.id) refuse(`module.json's id '${id}' differs from the record's`);
    if (!Number.isSafeInteger(version) || version < 1) refuse('version is a positive integer');
    if (typeof name !== 'string' || name.length < 1 || name.length > 60 || !PRINTABLE_ASCII.test(name)) refuse('name is 1 to 60 printable ASCII characters');
    if (typeof description !== 'string' || description.length > 160 || !PRINTABLE_ASCII.test(description)) refuse('description is 0 to 160 printable ASCII characters');
    if (typeof defaultEnabled !== 'boolean') refuse('defaultEnabled is true or false');
    if (!isModulePath(entry)) refuse('entry is a module-tree path ending in .mjs');
    if (entry !== record.entry) refuse(`module.json's entry '${entry}' differs from the record's`);
    if (!(entry in files)) refuse(`the tree has no entry file '${entry}'`);
    if (replaces !== undefined) {
        if (!REPLACEABLE_BRANCHES.includes(replaces)) refuse(`replaces names no replaceable branch: ${JSON.stringify(replaces)}`);
        if (!SUPPORTED_BRANCHES.includes(replaces)) refuse(`this host cannot replace the branch '${replaces}'`);
    }
    if (adds !== undefined) {
        if (adds !== 'unconnected') refuse('adds is "unconnected"');
        if (replaces !== undefined) refuse('a module both replaces and adds a branch');
        refuse('this host cannot add an unconnected branch');
    }
    return { id, version, name, description, defaultEnabled, entry, replaces: replaces ?? null, files };
}

/** The listing of config.jsModules (absent: none), in configured order; throws ModuleRefused. */
export function listModules(jsModules) {
    if (jsModules === undefined || jsModules === null) return [];
    if (!Array.isArray(jsModules)) throw new ModuleRefused('list', 'jsModules is an array');
    const modules = jsModules.map(listOne);
    modules.forEach((module, index) => {
        if (modules.findIndex((other) => other.id === module.id) !== index) throw new ModuleRefused(`'${module.id}'`, 'the id is configured twice');
    });
    return modules;
}
