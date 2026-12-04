// js/phase2/extensions/events.js: the modules' event listeners, api.on (phase2/extensions/
// API.md, section 3, "Event Hooks").
//
// Listeners run one at a time: the enabled modules in config.jsModules order, and each
// module's listeners in the order it registered them. Every listener gets its own copy of
// the payload. Each event ends its loop by one of four rules; only the rule's answers end it,
// and any other return value passes to the next listener.
import { statics } from '../../crt/statics.js';

/** How an event's loop of listeners ends. */
export const StopRule = Object.freeze({
    firstFalse: 'the first false stops it (an admission)',
    firstTrue: 'the first true stops it',
    firstText: 'the first non-empty string stops it',
    everyListener: 'every listener runs, and what they return is ignored',
});

/** Every event a module may listen to, with its rule (object_used's depends on its `how`). */
export const EVENTS = Object.freeze({
    cmd_before: StopRule.firstFalse,   // which "handled" also stops
    hero_step: StopRule.firstFalse,
    hero_kick: StopRule.firstFalse,
    hero_climb: StopRule.firstFalse,
    pick_lock: StopRule.firstFalse,
    monster_action: StopRule.firstFalse,
    monster_attack_hero: StopRule.firstFalse,
    attack_monster: StopRule.firstFalse,
    hero_attack_monster: StopRule.firstFalse,
    monster_lifesave: StopRule.firstTrue,
    chat: StopRule.firstTrue,
    object_used: StopRule.firstTrue,   // for apply, dip, invoke and read ("used_up" also stops); every listener for loot and broken
    door_message: StopRule.firstText,
    hero_bump: StopRule.everyListener,
    pickup: StopRule.everyListener,
    monster_killed: StopRule.everyListener,
    level_leave: StopRule.everyListener,
    level_travel: StopRule.everyListener,
    end_turn: StopRule.everyListener,
});

/**
 * The listeners of the current game: module id -> [{ event, callback }] in registration
 * order, the modules in installed order (the order of the Map). Part of the undo state, as a
 * module could register a listener during play.
 */
export const listeners = new Map();
statics('extensions/events', () => ({ listeners }), () => {});

/** A new game: no listeners. */
export function resetListeners() { listeners.clear(); }

/** api.on for module `id`, which is being installed now (after the modules before it). */
export function onApi(id) {
    listeners.set(id, []);
    return (event, callback) => {
        if (!Object.hasOwn(EVENTS, event)) throw new TypeError(`api.on: no event named ${JSON.stringify(event)}`);
        if (typeof callback !== 'function') throw new TypeError(`api.on('${event}'): the listener is not a function`);
        listeners.get(id).push({ event, callback });
    };
}

/** Whether any module listens to `event`. */
export const hasListeners = (event) => [...listeners.values()].some((list) => list.some((l) => l.event === event));

/** Whether `answer` ends the loop of an event with this rule. */
function stops(rule, answer, event) {
    switch (rule) {
    case StopRule.firstFalse: return answer === false || (event === 'cmd_before' && answer === 'handled');
    case StopRule.firstTrue: return answer === true || (event === 'object_used' && answer === 'used_up');
    case StopRule.firstText: return typeof answer === 'string' && answer !== '';
    default: return false;
    }
}

/**
 * Runs the listeners of `event` with copies of `payload`, under `rule` (the event's own, but
 * object_used's depends on its `how`). Returns the answer that ended the loop, or undefined
 * when none did.
 */
export async function dispatch(event, payload, rule = EVENTS[event]) {
    const called = [...listeners.values()].flat().filter((l) => l.event === event);
    for (const { callback } of called) {
        const answer = await callback(structuredClone(payload));
        if (stops(rule, answer, event)) return answer;
    }
    return undefined;
}
