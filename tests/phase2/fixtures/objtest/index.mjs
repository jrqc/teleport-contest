// A module for tests/phase2/objects.test.mjs (c-patch 017): one type of each rule an object spec
// may add, placed when the hero searches, and listeners that use them.
export const content = {
    namespace: 'objtest',
    objects: [
        { id: 'objtest:anvil', like: 'large box', name: 'anvil', weight: 5000, fixed: 'The anvil is bolted to the floor.' },
        { id: 'objtest:egg', like: 'large box', name: 'tin egg', weight: 20, holds: false, invokable: true },
        { id: 'objtest:pamphlet', like: 'novel', name: 'pamphlet', weight: 5 },
        { id: 'objtest:token', like: 'sack', name: 'brass token', weight: 5 },
        { id: 'objtest:leaflet', like: 'novel', name: 'leaflet', weight: 1 },
    ],
    monsters: [],
    artifacts: [
        { id: 'objtest:golden', object: 'objtest:egg', name: 'The Golden Egg', cost: 1000, identified: true },
        { id: 'objtest:plain', object: 'objtest:token', name: 'Plain Token' },
    ],
};

// The leaflet's passage (api.passage): a short line, a long one to break at a space, a word too
// long for a line, and a trailing newline to drop.
export const LEAFLET = `WELCOME TO THE TEST!
${'Test leaflets are read by tests, which check that every word of them is where it should be, '.repeat(2)}
${'x'.repeat(100)}
`;

// What the hero is given at each search: the anvil at the hero's feet, then the rest to carry,
// then a locked egg at the hero's feet; then the artifacts, each step printing what it saw.
const PLACED = [
    (api, hero) => api.createObject({ id: 'objtest:anvil' }, hero.x, hero.y),
    async (api) => {
        await api.createObject({ id: 'objtest:egg' });
        await api.createObject({ id: 'objtest:pamphlet' });
        await api.createObject({ id: 'objtest:token' });
        await api.createObject({ id: 'objtest:leaflet' });
    },
    async (api, hero) => {
        const egg = await api.createObject({ id: 'objtest:egg' }, hero.x, hero.y);
        await api.setLock(egg.oid, 'locked', true);
    },
    // the golden egg, and while it exists no second one
    async (api) => {
        const egg = await api.createObject({ id: 'objtest:egg', artifact: 'objtest:golden' });
        const again = await api.createObject({ id: 'objtest:egg', artifact: 'objtest:golden' });
        api.state.set('golden', egg.oid);
        await api.pline(`(artifact ${egg.artifact} called ${egg.called}; again ${again})`);
    },
    // used up, it is kept, so it can be made again
    async (api) => {
        const consumed = await api.consume(api.state.get('golden'));
        const remade = await api.createObject({ id: 'objtest:egg', artifact: 'objtest:golden' });
        await api.pline(`(consumed ${consumed}; remade ${remade?.artifact})`);
    },
    // an artifact not declared identified
    (api) => api.createObject({ id: 'objtest:token', artifact: 'objtest:plain' }),
    // a key, for the locked egg still at the hero's feet
    (api) => api.createObject({ id: 'skeleton key' }),
];

export function install(api) {
    api.on('cmd_before', async (name) => {
        if (name !== 'search') return true;
        const searches = (api.state.get('searches') ?? 0) + 1;
        api.state.set('searches', searches);
        await PLACED[searches - 1]?.(api, api.hero());
        return true;
    });
    api.on('object_used', async (item) => {
        api.state.set('used', [...(api.state.get('used') ?? []), `${item.how} ${item.type}`]);
        if (item.type === 'objtest:egg' && item.how === 'invoke') {
            await api.pline('The tin egg whirs.');
            return true;
        }
        if (item.type === 'objtest:pamphlet' && item.how === 'read') {
            await api.pline('You read the pamphlet and throw it away.');
            return 'used_up';
        }
        if (item.type === 'objtest:leaflet' && item.how === 'read') {
            await api.passage(LEAFLET);
            return true;
        }
        // loot and broken only watch: what a listener returns is ignored
        if (item.how === 'loot' || item.how === 'broken') {
            await api.pline(`(${item.how}: ${item.id})`);
            return true;
        }
        return false;
    });
    // the first attempt at a lock is refused, the next ones are not
    api.on('pick_lock', async (attempt) => {
        const attempts = (api.state.get('lock attempts') ?? 0) + 1;
        api.state.set('lock attempts', attempts);
        const what = attempt.object ? `${attempt.target} ${attempt.object.type}` : attempt.target;
        await api.pline(`(pick_lock ${what} with ${attempt.tool?.id} at ${attempt.x},${attempt.y}: ${attempts > 1 ? 'go' : 'no'})`);
        return attempts > 1;
    });
}
