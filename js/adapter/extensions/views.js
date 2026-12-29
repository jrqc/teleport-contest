// js/adapter/extensions/views.js: objects and monsters as a module sees them (phase2/extensions/
// API.md section 1, "Semantic Entity Views"): plain records copied from NetHack's own, never
// the records themselves. Making a view changes nothing and draws no random number.
import { cstrToText } from '../../crt/mem.js';
import { materialnm } from '../../nh/decl.js';
import { def_oc_syms } from '../../nh/drawing.js';
import { MGIVENNAME, has_mgivenname } from '../../nh/mextra.macros.js';
import { MALE, NEUTRAL } from '../../nh/monflag.h.js';
import { ONAME, has_oname } from '../../nh/obj.macros.js';
import { obj_descr, objects } from '../../nh/objects.js';
import { moduleArtifacts, moduleMonsters, moduleObjects } from './types.js';

/** An object type's own name, objects[otyp].oc_name ("bag of holding"; a module type's name). */
export const objectTypeName = (otyp) => cstrToText(obj_descr[objects[otyp].oc_name_idx].oc_name);

/** The ObjectView of NetHack object `obj`. */
export function objectView(obj) {
    const name = objectTypeName(obj.otyp);
    return {
        oid: obj.o_id,
        id: name,
        type: moduleObjects.get(obj.otyp)?.spec.id ?? name,
        quantity: obj.quan,
        class: String.fromCharCode(def_oc_syms[obj.oclass].sym),
        material: cstrToText(materialnm[objects[obj.otyp].oc_material]),
        called: has_oname(obj) ? cstrToText(ONAME(obj)) : null,
        eroded: obj.oeroded,
        artifact: moduleArtifacts.get(obj.oartifact)?.spec.id ?? null,
        locked: !!obj.olocked,
        broken: !!obj.obroken,
    };
}

/** A monster form's name: the male one where the species has gendered names ("dwarf lord"). */
export const formName = (data) => cstrToText(data.pmnames[MALE] ?? data.pmnames[NEUTRAL]);

/** The MonsterView of NetHack monster `monster`. */
export function monsterView(monster) {
    const name = formName(monster.data);
    return {
        mid: monster.m_id,
        name,
        type: moduleMonsters.get(monster.data.pmidx)?.spec.id ?? name,
        called: has_mgivenname(monster) ? cstrToText(MGIVENNAME(monster)) : null,
        x: monster.mx,
        y: monster.my,
        peaceful: !!monster.mpeaceful,
        tame: monster.mtame > 0,
    };
}
