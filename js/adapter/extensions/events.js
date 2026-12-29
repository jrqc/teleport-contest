// js/adapter/extensions/events.js: the modules' event listeners, api.on (phase2/extensions/
// API.md, section 3, "Event Hooks").
//
// Listeners run one at a time: the enabled modules in config.jsModules order, and each
// module's listeners in the order it registered them. Every listener gets its own copy of
// the payload. Each event ends its loop by its rule; only the rule's answers end it, and any
// other return value passes to the next listener.
// state outside the engine that undo captures and restores (js/crt/statics.js)
import { statics as undoable } from '../../crt/statics.js';

/** How an event's loop of listeners ends: whether a listener's answer stops it. */
export const StopRule = Object.freeze({
    firstFalse: (answer) => answer === false,   // an admission
    firstFalseOrHandled: (answer) => answer === false || answer === 'handled',
    firstTrue: (answer) => answer === true,
    firstTrueOrUsedUp: (answer) => answer === true || answer === 'used_up',
    firstText: (answer) => typeof answer === 'string' && answer !== '',
    everyListener: () => false,   // every listener runs, and what they return is ignored
});

/** Every event a module may listen to, with its rule (object_used's depends on its `how`). */
export const EVENTS = Object.freeze({
    cmd_before: StopRule.firstFalseOrHandled,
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
    object_used: StopRule.firstTrueOrUsedUp,   // for apply, dip, invoke and read; every listener for loot and broken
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
undoable('extensions/events', () => ({ listeners }));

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
export const hasListeners = (event) => [...listeners.values()].some((list) => list.some((listener) => listener.event === event));

/**
 * Runs the listeners of `event` with copies of `payload`, under rule `stops` (the event's own,
 * but object_used's depends on its `how`). Returns the answer that ended the loop, or undefined
 * when none did.
 */
export async function dispatch(event, payload, stops = EVENTS[event]) {
    const called = [...listeners.values()].flat().filter((listener) => listener.event === event);
    for (const { callback } of called) {
        const answer = await callback(structuredClone(payload));
        if (stops(answer)) return answer;
    }
    return undefined;
}
