// A module for tests/phase2/branch.test.mjs: a branch of two levels in place of Sokoban, a room
// on each, and the operations of a module's branch, run when the hero searches (s): the first
// search on the lower level runs the first step, and so on. Each step prints what it saw.
export const content = { namespace: 'branchtest', objects: [], monsters: [] };

// A room at the top left of the map: x 1..11, y 0..5, its floor x 2..10, y 1..4. Region
// coordinates are relative to the map's origin, x 1. The lower level's room has a locked door
// in its west wall at x 1, y 3, and a skeleton key beside it.
const ROOM = ['-----------', '|.........|', '|.........|', '|.........|', '|.........|', '-----------'];
const ORIGIN_X = 1;
export const ARRIVAL = { x: 3, y: 2 };
export const DOOR = { x: 1, y: 3 };

const room = async (api, stair, x, y) => {
    await api.des.level_init({ style: 'solidfill', fg: ' ' });
    await api.des.level_flags('mazelevel', 'noflip');
    await api.des.map({ x: ORIGIN_X, y: 0, map: ROOM.join('\n') });
    await api.des.region({ region: [2 - ORIGIN_X, 1, 10 - ORIGIN_X, 4], lit: 1 });
    await api.des.stair(stair, x - ORIGIN_X, y);
};

export const definition = {
    id: 'branchtest',
    displayName: 'Testland',
    nativeRole: 'sokoban',
    direction: 'up',
    levels: [
        {
            id: 'test-low', completionState: 'low_done',
            async build(api) {
                await room(api, 'up', 10, 4);
                await api.des.door('locked', DOOR.x - ORIGIN_X, DOOR.y);
                await api.des.object({ id: 'skeleton key', x: DOOR.x + 1 - ORIGIN_X, y: DOOR.y });
                // an arrival from anywhere but the stairs lands on one square
                const x = ARRIVAL.x - ORIGIN_X;
                await api.des.teleport_region({ region: [x, ARRIVAL.y, x, ARRIVAL.y] });
            },
        },
        { id: 'test-high', completionState: 'high_done', build: (api) => room(api, 'down', 10, 4) },
    ],
};

/** The squares of the level with an object of type `name` (a native one), as "x,y". */
function objectsNamed(api, name) {
    const found = [];
    for (let y = 0; y < 21; y++) {
        for (let x = 1; x < 80; x++) {
            if (api.objects_at(x, y).some((object) => object.id === name)) found.push(`${x},${y}`);
        }
    }
    return found;
}

const refused = async (operation) => {
    try {
        await operation();
        return 'no error';
    } catch (error) {
        return error.constructor.name;
    }
};

const STEPS = [
    // api.teleport(): to the arrival square, from wherever the hero is
    async (api) => {
        const landed = await api.teleport();
        const hero = api.hero();
        await api.pline(`(teleport ${landed} to ${hero.x},${hero.y})`);
    },
    // api.map.setTerrain: water, floor in a wall, and what it refuses
    async (api) => {
        const results = [
            await api.map.setTerrain(6, 3, 'moat'),
            await api.map.setTerrain(7, 3, 'pool'),
            await api.map.setTerrain(1, 2, 'floor'),
            await api.map.setTerrain(6, 3, 'moat'),
            await api.map.setTerrain(10, 4, 'floor'),   // the stairs
            await refused(() => api.map.setTerrain(8, 3, 'lava')),
        ];
        await api.pline(`(terrain ${results.join(' ')})`);
    },
    // api.markPrize: a prize at the hero's feet, and only one
    async (api) => {
        const hero = api.hero();
        const prize = await api.createObject({ id: 'tin opener' }, hero.x, hero.y);
        const other = await api.createObject({ id: 'tin opener' }, hero.x, hero.y);
        await api.pline(`(prize ${api.markPrize(prize.oid)} ${api.markPrize(other.oid)})`);
    },
    // after the prize was picked up: the achievement is recorded, so no prize again
    async (api) => {
        const hero = api.hero();
        const other = await api.createObject({ id: 'can of grease' }, hero.x, hero.y);
        await api.pline(`(prize again ${api.markPrize(other.oid)})`);
    },
    // api.sendObject: a whistle to the upper level, and what it refuses
    async (api) => {
        const hero = api.hero();
        const whistle = await api.createObject({ id: 'tin whistle' }, hero.x, hero.y);
        const carried = await api.createObject({ id: 'tin whistle' });
        const staying = await api.createObject({ id: 'magic whistle' }, hero.x, hero.y);
        const results = [
            await api.sendObject(whistle.oid, 'test-high'),
            objectsNamed(api, 'tin whistle').length,
            await api.sendObject(whistle.oid, 'test-high'),   // gone already
            await api.sendObject(carried.oid, 'test-high'),
            await api.sendObject(staying.oid, 'test-low'),    // the hero's level
            await refused(() => api.sendObject(staying.oid, 'oracle')),
        ];
        await api.pline(`(sent ${results.join(' ')})`);
    },
    // api.transfer: what it refuses, then to the upper level, asking for a square of its west
    // wall, so the hero lands beside it; a second transfer while that one is pending
    async (api) => {
        const results = [
            await refused(() => api.transfer('test-low', '')),   // the hero's level
            await refused(() => api.transfer('nowhere', '')),
            await refused(() => api.transfer('test-high', 7)),
            await refused(() => api.transfer('test-high', '', [0, 2])),
            await api.transfer('test-high', 'You climb into the upper room.', [1, 2]),
            await api.transfer('test-high', ''),
        ];
        await api.pline(`(transfer ${results.join(' ')})`);
    },
    // api.transfer to a free floor square: the hero lands on it
    (api) => api.transfer('test-high', '', [5, 2]),
];

export function install(api) {
    // door lines: "This door is locked." reworded with what the hook is told; before the others,
    // which are kept, a line of the module's own
    api.on('door_message', async (door) => {
        if (door.action === 'is_locked') {
            return `(door ${door.command} ${door.action} at ${door.x},${door.y} on ${door.level}: ${door.message})`;
        }
        await api.pline(`(door ${door.command} ${door.action})`);
        return undefined;
    });
    // a door's first unlocking is refused, the next is not
    api.on('pick_lock', async (attempt) => {
        const refused = !api.state.get('door tried');
        api.state.set('door tried', true);
        await api.pline(`(pick_lock ${attempt.target} with ${attempt.tool?.id} at ${attempt.x},${attempt.y}: ${refused ? 'no' : 'go'})`);
        return !refused;
    });
    api.on('cmd_before', async (name) => {
        if (name !== 'search') return true;
        const level = api.hero().level;
        if (level === 'test-high') {
            await api.pline(`(whistles ${objectsNamed(api, 'tin whistle').join(' ') || 'none'})`);
            return true;
        }
        if (level !== 'test-low') return true;
        const step = api.state.get('step') ?? 0;
        api.state.set('step', step + 1);
        await STEPS[step]?.(api);
        return true;
    });
}
