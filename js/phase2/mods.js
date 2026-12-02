// js/phase2/mods.js: which extension modules a game enables (phase2/extensions/API.md,
// "Module identity and loading" and "The mods option").
//
// `installed` lists the session's modules (config.jsModules; none until the extension host
// is built). `chosen` is the mods option's list of ids, or null when the rc file has none,
// in which case each module's defaultEnabled decides.
export const mods = { installed: [], chosen: null };

export function resetMods(installed = []) {
    mods.installed = installed;
    mods.chosen = null;
}

/** The option's list starts over: back to the defaults, or empty. */
export function clearChoice(toDefault) { mods.chosen = toDefault ? null : []; }

/** One listed name (ids compare without case); an error message when no installed module has it. */
export function choose(name) {
    const m = mods.installed.find((x) => x.id === name.toLowerCase());
    if (!m) return `mods: no extension named '${name}'`;
    if (!mods.chosen.includes(m.id)) mods.chosen.push(m.id);
    return null;
}

/** The modules enabled in this game, in installed order. */
export function enabled() {
    return mods.installed.filter((m) => (mods.chosen ? mods.chosen.includes(m.id) : m.defaultEnabled));
}

/** The option's value as the game reports it: the enabled ids, or 'none'. */
export function value() {
    const ids = enabled().map((m) => m.id);
    return ids.length ? ids.join(' ') : 'none';
}
