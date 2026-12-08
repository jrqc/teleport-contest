// js/phase2/livesnap/homes.js: the engine object the global records' field tables read: every
// global home of the engine (js/nh/decl.js's structs, $G's pointers) by its C name, and
// `state`, what the Livesnap session keeps beside the engine (the game id, the seed).
import * as decl from '../../nh/decl.js';
import { $G } from '../../nh/globals.js';

export const engineHomes = (state) => ({ ...decl, $G, state });
