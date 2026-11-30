// aggregate-lib.mjs: helpers shared by the Stage 1 analysis scripts.
import { TREE_REL } from '../tree.mjs';
export const TREE_PREFIX = TREE_REL + '/';
/** Path relative to the recorder tree (src/x.c, include/x.h, nhlua/lua/src/x.c). */
export const short = (f) => (f && f.startsWith(TREE_PREFIX) ? f.slice(TREE_PREFIX.length) : f);
