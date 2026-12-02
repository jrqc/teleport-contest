# Fuzz 20261202T210419 (commit 7e85a88)

180 cases: 180 pass, 0 fail, 0 not recorded

| Cases | First divergence (C caller of the first differing RNG call, or error) | Examples |
|---|---|---|

## Levels reached (58 distinct; cases that visited each)

- **Gehennom**: 1 valley (17), 4 juiblex (1), 5 juiblex (1), 6 juiblex (1), 6 baalz (1), 7 (1), 8 baalz (1), 10 orcus (2), 11 wizard1 (1), 12 wizard2 (1), 13 wizard1 (1), 17 (1), 18 fakewiz1 (1), 20 sanctum (2)
- **Sokoban**: 1 soko1 (2), 4 soko4 (1)
- **The Dungeons of Doom**: 1 (180), 2 (6), 3 (4), 4 (5), 5 oracle (1), 5 (2), 6 (2), 6 oracle (1), 7 (3), 7 oracle (1), 8 (7), 8 oracle (1), 9 (1), 10 bigrm (1), 10 (1), 13 (1), 14 (1), 16 rogue (2), 17 rogue (1), 19 (2), 20 (2), 23 medusa (1), 25 (1), 26 castle (2), 26 medusa (1), 29 castle (1)
- **The Elemental Planes**: 1 astral (2), 2 water (1), 5 earth (1)
- **The Gnomish Mines**: 3 minetn (1), 8 minend (1)
- **The Quest**: 1 Pri-strt (1), 1 Sam-strt (1), 1 Mon-strt (1), 3 Ran-loca (1), 3 Sam-loca (1), 3 Pri-loca (1), 3 Mon-loca (1), 6 Val-goal (1)
- **The Tutorial**: 1 tut-1 (1)
- **Vlad's Tower**: 2 tower2 (1), 3 tower3 (1)

Special levels: valley, juiblex, baalz, orcus, wizard1, wizard2, fakewiz1, sanctum, soko1, soko4, oracle, bigrm, rogue, medusa, castle, astral, water, earth, minetn, minend, Pri-strt, Sam-strt, Mon-strt, Ran-loca, Sam-loca, Pri-loca, Mon-loca, Val-goal, tut-1, tower2, tower3

## Recheck with OPTIONS=mods:none

The 180 recordings through the adapter with `OPTIONS=mods:none` appended to every segment's
options file (`node tools/p2/adapter-check.mjs --rc-add 'OPTIONS=mods:none'`): 180/180 sessions,
screens 115,494/115,494, RNG equal on every step, frames 1,097/1,097.
