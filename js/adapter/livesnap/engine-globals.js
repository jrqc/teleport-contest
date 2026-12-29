// js/adapter/livesnap/engine-globals.js: the one object the global records' field tables read and
// write: the engine's globals by their C names (js/nh/decl.js's structs such as u, svm and
// gs, and $G's pointers), and `state`, what the Livesnap session keeps beside the engine (the
// game id, the seed).
import * as decl from '../../nh/decl.js';
import { $G } from '../../nh/globals.js';

export const engineGlobals = (state) => ({ ...decl, $G, state });
