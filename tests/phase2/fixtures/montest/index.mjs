// A module for tests/phase2/monsters.test.mjs (c-patch 018): a gnat swarm placed beside the hero
// when the hero searches, and listeners that say what they see.
export const content = {
    namespace: 'montest',
    objects: [],
    monsters: [{ id: 'montest:gnat', like: 'jackal', name: 'gnat swarm', speed: 12 }],
};

const NEIGHBORS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

const count = (api, key) => {
    const value = (api.state.get(key) ?? 0) + 1;
    api.state.set(key, value);
    return value;
};

export function install(api) {
    api.on('cmd_before', async (name) => {
        if (name === 'search' && count(api, 'searches') === 1) {
            const hero = api.hero();
            for (const [dx, dy] of NEIGHBORS) {
                if (await api.monster.create({ id: 'montest:gnat' }, hero.x + dx, hero.y + dy)) break;
            }
        }
        return true;
    });
    // its first turn is the module's; then NetHack's, and the first one that follows is shown
    api.on('monster_action', async (monster) => {
        if (monster.type !== 'montest:gnat') await api.pline(`(not a module monster: ${monster.type})`);
        if (monster.phase === 'after') {
            if (count(api, 'afters') === 1) await api.pline(`(after: ${monster.name})`);
            return true;
        }
        if (count(api, 'turns') === 1) {
            await api.pline('The gnat swarm hums.');
            return false;
        }
        return true;
    });
    // its first bite is held back
    api.on('monster_attack_hero', async (monster) => {
        if (count(api, 'attacks') === 1) {
            await api.pline(`The ${monster.name} holds back (attack ${monster.slot}).`);
            return false;
        }
        return true;
    });
    api.on('monster_killed', async (monster) => { await api.pline(`(killed, ${monster.how}: ${monster.name})`); });
    api.on('chat', async (monster) => {
        await api.pline(`The ${monster.name} buzzes a greeting.`);
        return true;
    });
    api.on('pickup', async (item) => { await api.pline(`(picked up ${item.quantity} ${item.id})`); });
}
