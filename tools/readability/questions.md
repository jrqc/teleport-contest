Answer each question in one to three sentences, from the code in the diff. Name the function or
value that decides, where there is one. If you could not find the answer, write "not found" and
give your best guess after it.

Undo and redo
1. A count typed at a command boundary is followed by the undo key. For which counts does the undo key NOT undo, and what happens to the key instead?
2. With the number_pad option on, which key starts a count for the undo key at a command boundary?
3. With number_pad off, which condition makes ^Y the undo key instead of ^Z?
4. When a new move starts while undone moves are waiting to be redone, what two things happen to the history and to the game?
5. When the history holds more points than its limit allows, which point is dropped?
6. After the player types "#undo 3" and Enter, at what moment are the three moves actually undone, and what carries the request until then?
7. With the undo option off, how many moves does a bare #undo move, and is anything restored?
8. An extended-command prompt is cancelled with nothing typed. What happens (a) when undone moves are waiting, and (b) when none are?
9. The undo key arrives while the engine is in the middle of a count. What does the session do before undoing, how many times at most, and what if that does not work?
10. In what form does a history point keep its screen: what holds the characters, and what holds each cell's color and attributes?
11. In that form, how is the color "default" encoded, and where do the attribute bits go?
12. Which two groups of engine state does the undo capture set aside on its first capture and never copy again?
13. When the undo history runs in its checking mode, what does each capture verify, and what happens if the check fails?
14. Besides the copies of objects and the module statics, what two other things does a captured point record?
15. When a point is restored, under what condition is a module's statics setter called?
16. What does an undo or redo return as its observation: give its phase and its rng and animationFrames values.

Extensions
17. Which return values of a cmd_before listener stop the dispatch, and what does the host tell the C code for each?
18. After a hero_step listener runs and does not veto, how does the host decide whether to tell C that the hero was moved?
19. Name four events for which every listener runs and its return value is ignored.
20. In what order are an event's listeners called when several modules listen?
21. Does a listener receive the payload object itself? What exactly does it receive?
22. What happens when a module calls api.on with an event name that does not exist?
23. What does api.state.set store when the value is undefined?
24. Name three kinds of value or key that api.state.set refuses, with the limit or name for each.
25. Does api.state.get return the stored object itself? What does it return?
26. How do module state values stored with api.state.set get undone with the rest of the game?
27. For object_used, which listener answer makes the host tell C that the object was used up, and which means the use was handled?
28. Which answer of a door_message listener ends the dispatch?
29. What does the end_turn hook pass its listeners, and what does the host do after they run?
30. What is the end_turn hook's answer to C when no module listens to end_turn?

Livesnap
31. What two values must a record carry for the import to accept it as a session record at all?
32. Which launch settings must equal the config's for an import to proceed, and which defaults are assumed when one is missing? Which config field is never compared?
33. How are the record's modules matched against config.jsModules: what must be equal, and may the config list modules the record does not?
34. Which extension keys does the import accept, and what does it do with any other?
35. Which schema record kind fills the defaults of each part, by part id?
36. Where does the imported game's player name come from, and why is it needed before the game is read?
37. When does exportLivesnap refuse to export? Give three conditions.
38. How does the export read the other levels without changing the game?
39. What game id does a game that was not imported get when it first exports?
40. How does an import set the game's undo option?
