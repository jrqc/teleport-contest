// js/crt/statics.js: the registry of every transpiled module's statics. Hand-written runtime.
//
// C file-scope statics and function statics are module bindings in the generated code, out
// of reach of other modules. Each object-world module registers them once, as it loads:
// get() returns them by name; set(s) assigns the reassignable ones (scalars and pointers)
// from s. Records and arrays are const bindings, changed in place. The undo history
// (js/adapter/undo/state.js) saves and restores them through this list.
export const staticsList = [];

/**
 * Generated code: module name, () => ({ name: value, ... }), (s) => assign from s. Without set,
 * every binding is an object changed in place (js/adapter registers its Maps this way, as undoable).
 */
export function statics(module, get, set) { staticsList.push({ module, get, set }); }
