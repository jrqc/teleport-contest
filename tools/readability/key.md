Answer key (checked against js/adapter at 4c424d5; the same code at 38f860b under js/phase2). A
answer is right when it states the deciding fact; partial = half.

1. A count of only zeros ("0", "00"): History.route falls through, startMove() runs and the key goes to the game (KEY_TO_GAME).
2. 'n' (route: iflags.num_pad && key === 'n' starts this.count = '').
3. iflags.num_pad_mode === 1 (SWAP_Y_AND_Z, number_pad:-1, QWERTZ): undoKey() returns ^Y.
4. startMove(): points after current are dropped (newest = current, points.length = current + 1) and undoConduct.count (u.uconduct.reserved1) rises by one.
5. The oldest: points.shift() when points.length > limit + 1.
6. At the next command boundary, in History.boundary(): undoCommand() stores this.request = {direction, moves}; boundary() runs go(direction * moves, true).
7. 0 moves (moves = 0 when !iflags.undo); go(0, true) restores the current point (always), so nothing changes.
8. (a) go(0, true): back to the current point (the point before '#'). (b) the current point is captured again with the new observation (the keys join the move before).
9. Feeds ESC to the engine, at most twice, until atCommand; otherwise throws Error('undo: Esc did not end the count').
10. packScreen: one string of all characters (chars) and a Uint16Array (looks) of color << 3 | attr per cell, plus the cursor.
11. 'default' is 256 (PACKED_DEFAULT); color shifted left by 3 (ATTR_SHIFT), attr in the low 3 bits (ATTR_MASK 7).
12. LEFT_OUT (termcap nomux_out: scratch) and FIXED tables (mons_init, objects obj_descr/obj_init, artilist, allopt_init, initblstats, color_256_definitions, url, earlyarg): setAside() puts them in this.skip.
13. checkFixed(): the FIXED tables are unchanged since the first capture; else throws Error('undo: a table taken as fixed changed ...').
14. The Lua heap state (luaHeapState()) and the storage journal position (journal.pos).
15. restoreStatics: set(was) only when the module has a setter and some current value differs from the saved one.
16. phase 'command', rng [] and animationFrames [] (History.go), with the point's turn and unpacked screen.
17. false (veto: vetoOrRun -> P2.VETO) and 'handled' (P2.HANDLED); StopRule.firstFalseOrHandled.
18. Compares u.ux/u.uy with fromX/fromY: P2.MOVED when they changed, else P2.RUN.
19. Any four of hero_bump, pickup, monster_killed, level_leave, level_travel, end_turn (StopRule.everyListener).
20. Module order (the listeners Map: install order), then each module's registration order.
21. No: a structuredClone of the payload.
22. TypeError('api.on: no event named "..."').
23. null.
24. Any three: key '__proto__'; a member named __proto__; a member 'constructor' whose value has its own 'prototype'; nesting deeper than 256 levels (counted from 5); a string longer than 1,048,576 code points.
25. No: a deep copy (JSON.parse(JSON.stringify(value))); undefined when absent.
26. moduleStates is registered with the undo statics (undoable('extensions/persistence', ...)), so captures copy it and restores write it back.
27. 'used_up' -> P2.USED_UP; true -> P2.HANDLED (StopRule.firstTrueOrUsedUp).
28. The first non-empty string (StopRule.firstText).
29. { timeSpent: !!timeSpent } (context.move != 0); then it returns P2.REDRAW, and C calls flush_screen(1).
30. P2.RUN (no listeners: no dispatch, no redraw).
31. format 'mazes-phase2-session-3' and game.schemaVersion 1 (importConfig throws otherwise).
32. seed, datetime, tzOffset (default 0), nethackrc, unix_username, configfile_path (default CONFIGFILE, /home/rodney/.nethackrc); historyLimit is never compared (taken from config).
33. Each record module, in order, must be found later in config.jsModules with equal {id, entry, files} (jsonEqual); the config may list others (they stay installed, disabled).
34. org.nethack.saddle-carrier-history, org.nethack.mail-response-command, the modules and map-descriptions extensions; any other: RangeError('livesnap: the extension data at ... is not read yet').
35. 'global' -> globalDocument, 'presentation' -> presentationDocument, any other (levels) -> levelDocument (partsWithDefaults / withDefaults).
36. record.game.parts.global.player.name (importer.playerName): main() uses it in place of asking "Who are you?" before it would restore (c-patch 029).
37. Any three: not at a command boundary or the game ended; two timers share an id (bones); reading the kept levels takes more than 6 s (LEVELS_BUDGET_MS 6000); the tutorial and its suspended game disagree; a kept level has no level file.
38. Inside an undo capture: undo.capture(), getlev() each kept level from its file, then undo.restore(before).
39. `game:${seed}.${datetime}` (exportLivesnap).
40. iflags.undo = record.settings.historyEnabled ? 1 : 0 (importerOf).
