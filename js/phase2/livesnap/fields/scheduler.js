// js/phase2/livesnap/fields/scheduler.js: the Timer record (phase2/state/FIELDS.md 9.5) of a
// struct fe (timeout.c), whose queue order (10.3) is gt.timer_base's, and the LightSource
// record (9.4) of a struct ls_t (light.c).
import { TIMER as KIND } from '../../../nh/timeout.h.js';
import { custom, int64, key } from './convert.js';
import { levelIdOf } from './ids.js';
import { u, gy } from '../../../nh/decl.js';
import { LS_OBJECT, LS_MONSTER } from '../../../nh/vision.h.js';

// a level timer's square, packed in its argument as (x << 16) | y (timeout.c melt_ice_away())
const packed = ([x, y]) => (x << 16) | y;
const unpacked = (arg) => [(arg >>> 16) & 0xffff, arg & 0xffff];

/** The fields of a timer. A level timer is the current level's (the export writes no other). */
export const TIMER = {
    id: custom((t) => `timer:${t.tid}`, (t, id) => { t.tid = Number(id.slice('timer:'.length)); }),
    deadline: int64('timeout'),
    kind: key('timerKind', 'kind'),
    action: key('timerAction', 'func_index'),
    target: custom(
        (t, cx) => (t.kind === KIND.LEVEL ? { level: levelIdOf(u.uz), position: unpacked(Number(t.arg.a_long)) } : cx.ref(t.arg.a_obj)),
        (t, wire, cx) => { if (t.kind === KIND.LEVEL) t.arg.a_long = packed(wire.position); else t.arg.a_obj = cx.resolve(wire); }),
    extensions: custom(() => ({}), () => {}),
};

// ---- light sources (FIELDS.md 9.4): struct ls_t (light.c), whose position follows its target ----
/** Whether light source `ls` is the hero's own (a polymorphed hero's form that emits light). */
const heroAttached = (ls) => ls.type === LS_MONSTER && ls.id.a_monst === gy.youmonst;

/** The light's identity: its target's (light:object:<o_id>, light:monster:<m_id>) or the hero's. */
export const lightIdOf = (ls) => (heroAttached(ls) ? 'light:hero'
    : ls.type === LS_OBJECT ? `light:object:${ls.id.a_obj.o_id}` : `light:monster:${ls.id.a_monst.m_id}`);

/** The fields of a light source. The vision pass (light.c do_light_sources()) finds its square. */
export const LIGHT_SOURCE = {
    id: custom(lightIdOf, () => {}),
    radius: 'range',
    heroAttached: custom(heroAttached, (ls, attached) => { if (attached) { ls.type = LS_MONSTER; ls.id.a_monst = gy.youmonst; } }),
    target: custom(
        (ls, cx) => (heroAttached(ls) ? null : cx.ref(ls.type === LS_OBJECT ? ls.id.a_obj : ls.id.a_monst)),
        (ls, wire, cx) => {
            if (wire === null) return;
            const target = cx.resolve(wire);
            ls.type = wire.$ref.includes('/objects/') ? LS_OBJECT : LS_MONSTER;
            if (ls.type === LS_OBJECT) ls.id.a_obj = target; else ls.id.a_monst = target;
        }),
    extensions: custom(() => ({}), () => {}),
};
