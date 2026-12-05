// A module for tests/phase2/objects.test.mjs (c-patch 017): one type of each rule an object spec
// may add, placed when the hero searches, and listeners that use them.
export const content = {
    namespace: 'objtest',
    objects: [
        { id: 'objtest:anvil', like: 'large box', name: 'anvil', weight: 5000, fixed: 'The anvil is bolted to the floor.' },
        { id: 'objtest:egg', like: 'large box', name: 'tin egg', weight: 20, holds: false, invokable: true },
        { id: 'objtest:pamphlet', like: 'novel', name: 'pamphlet', weight: 5 },
        { id: 'objtest:token', like: 'sack', name: 'brass token', weight: 5 },
    ],
    monsters: [],
};

// What the hero is given at each search: the anvil at the hero's feet, then the rest to carry,
// then a locked egg at the hero's feet.
const PLACED = [
    (api, hero) => api.createObject({ id: 'objtest:anvil' }, hero.x, hero.y),
    async (api) => {
        await api.createObject({ id: 'objtest:egg' });
        await api.createObject({ id: 'objtest:pamphlet' });
        await api.createObject({ id: 'objtest:token' });
    },
    async (api, hero) => {
        const egg = await api.createObject({ id: 'objtest:egg' }, hero.x, hero.y);
        await api.setLock(egg.oid, 'locked', true);
    },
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
        // loot and broken only watch: what a listener returns is ignored
        if (item.how === 'loot' || item.how === 'broken') {
            await api.pline(`(${item.how}: ${item.id})`);
            return true;
        }
        return false;
    });
}
