// js/adapter/extensions/loaded.js: what the current game's modules declared, in installed order:
// [{ listing, exports, api }], with `listing` from module.json, `exports` the entry file's
// exports and `api` the one its install(api) received (its builders receive it too). index.js
// fills it when the game is made; the rest of the host reads it. It never changes during a
// game, so it is not part of the undo state.
export const loaded = [];
