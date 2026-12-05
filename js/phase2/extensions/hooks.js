// js/phase2/extensions/hooks.js: the places where NetHack asks the modules' listeners
// (phase2/extensions/API.md section 3, "Event Hooks"; c-patch 012).
//
// Each p2_* function is NetHack's call at one hook's place. It makes the event's payload from
// NetHack's own records, runs the listeners (events.js), and gives NetHack their answer as a
// name of include/p2.h's enum p2_answer, P2.RUN (go on as without modules), P2.VETO (do not do
// it), P2.HANDLED (a listener did it in NetHack's place), P2.MOVED (a listener moved the hero)
// or P2.REDRAW (bring the screen up to date). The C compares with the same names (P2_RUN, ...).
import { cstrInto, cstrToJs, cstrToText } from '../../crt/mem.js';
import { u } from '../../nh/decl.js';
import { P2 } from '../../nh/p2.h.js';
import { StopRule, dispatch, hasListeners } from './events.js';
import { heroLevelId } from './levels.js';
import { endReflections } from './map.js';
import { moduleMonsters } from './types.js';
import { monsterView, objectView } from './views.js';

/** A step's payload: from <fromX, fromY> to <x, y> on the hero's level. */
const stepPayload = (fromX, fromY, x, y) => ({ from: { x: fromX, y: fromY }, to: { x, y }, level: heroLevelId() });

/** The answer of an admission hook (the first false stops it): P2.VETO or P2.RUN. */
const admission = (answer) => (answer === false ? P2.VETO : P2.RUN);

/** C (can_do_extcmd): cmd_before, for the command named `name` (ext_func_tab's ef_txt). */
export async function p2_cmd_before(name) {
    const answer = await dispatch('cmd_before', cstrToJs(name));
    return answer === 'handled' ? P2.HANDLED : admission(answer);
}

/**
 * C (domove_core): hero_step, the step test_move admitted. A listener that moved the hero
 * (api.teleport) ends the step where the hero is now.
 */
export async function p2_hero_step(fromX, fromY, x, y) {
    const answer = await dispatch('hero_step', stepPayload(fromX, fromY, x, y));
    if (answer === false) return P2.VETO;
    return u.ux !== fromX || u.uy !== fromY ? P2.MOVED : P2.RUN;
}

/** C (domove_core): hero_bump, a step test_move refused. The listeners only look. */
export async function p2_hero_bump(fromX, fromY, x, y) {
    await dispatch('hero_bump', stepPayload(fromX, fromY, x, y));
}

/** C (dokick): hero_kick, a kick from <fromX, fromY> at <x, y>. P2.VETO: no kick, but its turn. */
export async function p2_hero_kick(fromX, fromY, x, y) {
    return admission(await dispatch('hero_kick', stepPayload(fromX, fromY, x, y)));
}

/** C (doup): hero_climb, `<` where nothing leads up. P2.VETO: a turn instead of the refusal. */
export async function p2_hero_climb(x, y) {
    return admission(await dispatch('hero_climb', { at: { x, y }, level: heroLevelId() }));
}

/**
 * C (goto_level): level_leave, while the hero and the old level are still current. The old
 * level's mirrors end once the listeners have run.
 */
export async function p2_level_leave() {
    await dispatch('level_leave', undefined);
    endReflections();
}

/** C (goto_level's end): level_travel, from level `from` (a d_level) to the hero's. */
export async function p2_level_travel(from, isNew) {
    await dispatch('level_travel', {
        from: { dnum: from.dnum, dlevel: from.dlevel },
        to: { dnum: u.uz.dnum, dlevel: u.uz.dlevel, x: u.ux, y: u.uy },
        new_level: !!isNew,
    });
}

/**
 * C (moveloop_core's end): end_turn. When a module listens, NetHack then brings the screen up
 * to date (P2.REDRAW), as the listeners may have changed it.
 */
export async function p2_end_turn(timeSpent) {
    if (!hasListeners('end_turn')) return P2.RUN;
    await dispatch('end_turn', { timeSpent: !!timeSpent });
    return P2.REDRAW;
}

/**
 * C (the attack sites, c-patch 015): attack_monster when `monster` is of a module's type, then
 * hero_attack_monster when `heroHook` is set, the attack being of `kind` ("melee",
 * "projectile" or "magic:<name>"). P2.VETO: the monster evades the effect.
 */
export async function p2_attack_monster(monster, kind, heroHook) {
    const moduleTarget = moduleMonsters.has(monster.data.pmidx) && hasListeners('attack_monster');
    if (!moduleTarget && !(heroHook && hasListeners('hero_attack_monster'))) return P2.RUN;
    const attack = { ...monsterView(monster), kind: cstrToJs(kind) };
    if (moduleTarget && await dispatch('attack_monster', attack) === false) return P2.VETO;
    if (heroHook && await dispatch('hero_attack_monster', attack) === false) return P2.VETO;
    return P2.RUN;
}

/**
 * C (lifesaved_monster): monster_lifesave, for a dying monster no amulet saves. P2.HANDLED:
 * a listener saves it, and NetHack restores it as the amulet would.
 */
export async function p2_monster_lifesave(monster) {
    if (!hasListeners('monster_lifesave')) return P2.RUN;
    return await dispatch('monster_lifesave', monsterView(monster)) === true ? P2.HANDLED : P2.RUN;
}

/**
 * How object_used's listeners end, by its `how`: at the first that uses the object, or, for a
 * box looted or its lock broken, after every listener, as they only watch.
 */
const OBJECT_USED_RULES = Object.freeze({
    apply: StopRule.firstTrueOrUsedUp, dip: StopRule.firstTrueOrUsedUp, invoke: StopRule.firstTrueOrUsedUp,
    read: StopRule.firstTrueOrUsedUp, loot: StopRule.everyListener, broken: StopRule.everyListener,
});

/**
 * C (doapply, dodip, arti_invoke, doread, seffects, use_container, tipcontainer,
 * breakchestlock; c-patch 017): object_used, `obj` used as `how` says. P2.HANDLED: a listener
 * used it; P2.USED_UP: and NetHack uses it up (C p2_used_by_module).
 */
export async function p2_object_used(obj, how) {
    if (!hasListeners('object_used')) return P2.RUN;
    const kind = cstrToJs(how);
    const answer = await dispatch('object_used', { ...objectView(obj), how: kind }, OBJECT_USED_RULES[kind]);
    if (answer === 'used_up') return P2.USED_UP;
    return answer === true ? P2.HANDLED : P2.RUN;
}

/**
 * C (p2_dochug, c-patch 018): monster_action, `phase` "before" or "after" a module's monster's
 * turn. P2.VETO: a "before" listener took the turn. The "after" listeners only watch.
 */
export async function p2_monster_action(monster, phase) {
    if (!hasListeners('monster_action')) return P2.RUN;
    const when = cstrToJs(phase);
    const answer = await dispatch('monster_action', { ...monsterView(monster), phase: when },
        when === 'before' ? StopRule.firstFalse : StopRule.everyListener);
    return answer === false ? P2.VETO : P2.RUN;
}

/** C (mattacku): monster_attack_hero, attack slot `slot` (1-based) of a module's monster. P2.VETO: skip it. */
export async function p2_monster_attack_hero(monster, slot) {
    if (!hasListeners('monster_attack_hero')) return P2.RUN;
    return admission(await dispatch('monster_attack_hero', { ...monsterView(monster), slot }));
}

/** C (xkilled, monkilled): monster_killed, `how` "hero" or "other". The listeners only watch. */
export async function p2_monster_killed(monster, how) {
    if (!hasListeners('monster_killed')) return;
    await dispatch('monster_killed', { ...monsterView(monster), how: cstrToJs(how) });
}

/** C (dochat): chat with `monster`. P2.HANDLED: a listener spoke, in NetHack's place. */
export async function p2_chat(monster) {
    if (!hasListeners('chat')) return P2.RUN;
    return await dispatch('chat', monsterView(monster)) === true ? P2.HANDLED : P2.RUN;
}

/**
 * C (pickup_object): pickup, after the inventory line: the stack `obj` the picked-up object
 * joined, `count` of them picked up. The listeners only watch.
 */
export async function p2_pickup(obj, count) {
    if (!hasListeners('pickup')) return;
    await dispatch('pickup', { ...objectView(obj), quantity: count });
}

/**
 * C (pick_lock, c-patch 021): pick_lock, an attempt with `tool` (null: autounlock with no tool)
 * on `box` at <x, y>, the hero's square, or on the door at <x, y> (`box` null). P2.VETO: a
 * listener refused it.
 */
export async function p2_pick_lock(tool, x, y, box) {
    if (!hasListeners('pick_lock')) return P2.RUN;
    const attempt = { tool: tool ? objectView(tool) : null, target: box ? 'box' : 'door', x, y };
    if (box) attempt.object = objectView(box);
    return admission(await dispatch('pick_lock', attempt));
}

/** The door line a door line's statement is printing (c-patch 023): { x, y, command, action }, or null. */
let doorLine = null;

/** C (a door line's statement): the line about to be printed is about the door at <x, y>, unless `command` is null. */
export function p2_door_begin(x, y, command, action) {
    doorLine = command ? { x, y, command: cstrToJs(command), action: cstrToJs(action) } : null;
}

/** C (a door line's statement): the door line is printed, or NetHack did not print it. */
export function p2_door_end() {
    doorLine = null;
}

/**
 * C (vpline): door_message about `line`, formatted, when it is the door line. The first
 * listener's non-empty text replaces it in vpline's `buffer` of `size` bytes. Whether it did.
 */
export async function p2_door_line(line, buffer, size) {
    const door = doorLine;
    doorLine = null;   // the listeners' own lines are no door lines
    if (!door || !hasListeners('door_message')) return false;
    const { x, y, action, command } = door;
    const replacement = await dispatch('door_message', { x, y, level: heroLevelId(), action, command, message: cstrToText(line) });
    if (replacement === undefined) return false;
    cstrInto(buffer, replacement, size);
    return true;
}
