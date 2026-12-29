// js/adapter/extensions/mods.js: which extension modules a game enables (phase2/extensions/API.md,
// "Module identity and loading" and "The mods option").
//
// `installed` lists the session's modules (config.jsModules, listed by extensions/modules.js).
// `chosen` is the mods option's list of ids, or null when the rc file has none, in which case
// each module's defaultEnabled decides. At most one enabled module replaces a native branch.
export const mods = { installed: [], chosen: null };

export function resetMods(installed = []) {
    mods.installed = installed;
    mods.chosen = null;
}

/** The option's list starts over: back to the defaults, or empty. */
export function clearChoice(toDefault) { mods.chosen = toDefault ? null : []; }

/**
 * One listed name (ids compare without case); an error message when no installed module has
 * it, or when an earlier listed module replaces the same branch (the first listed stays).
 */
export function choose(name) {
    const module = mods.installed.find((m) => m.id === name.toLowerCase());
    if (!module) return `mods: no extension named '${name}'`;
    if (mods.chosen.includes(module.id)) return null;
    const rival = module.replaces && mods.installed.find((m) => mods.chosen.includes(m.id) && m.replaces === module.replaces);
    if (rival) return `mods: '${module.id}' replaces the same branch as '${rival.id}'`;
    mods.chosen.push(module.id);
    return null;
}

/** The modules enabled in this game, in installed order; of two that replace one branch, the first. */
export function enabled() {
    const on = mods.installed.filter((m) => (mods.chosen ? mods.chosen.includes(m.id) : m.defaultEnabled));
    return on.filter((m, index) => !m.replaces || on.findIndex((other) => other.replaces === m.replaces) === index);
}

/**
 * The selector's choice (win/tty/wintty.c p2_extensions_selector): the modules picked there,
 * by their index in `installed`, are the enabled ones, as if the mods option listed them. Of
 * picked modules that replace one branch only one stays: one picked anew (not enabled before)
 * over one enabled already, else the first installed.
 */
export function acceptSelection(picked) {
    const before = enabled();
    const chosen = mods.installed.filter((m, index) => picked.includes(index));
    const stays = (module) => {
        if (!module.replaces) return true;
        const rivals = chosen.filter((m) => m.replaces === module.replaces);
        return (rivals.find((m) => !before.includes(m)) ?? rivals[0]) === module;
    };
    mods.chosen = chosen.filter(stays).map((m) => m.id);
}

/** A restored game: the modules its save names are the enabled ones (a TypeError when one is not installed). */
export function enableSaved(ids) {
    const missing = ids.find((id) => !mods.installed.some((m) => m.id === id));
    if (missing) throw new TypeError(`restore: the save's module '${missing}' is not configured`);
    mods.chosen = [...ids];
}

/** The option's value as the game reports it: the enabled ids, or 'none'. */
export function value() {
    const ids = enabled().map((m) => m.id);
    return ids.length ? ids.join(' ') : 'none';
}
