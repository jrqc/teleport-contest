// A module for tests/phase2/des.test.mjs: when the hero searches, a hole is made at runtime
// with api.des.trap on the first floor square east of the hero that the hero sees and that has
// no trap, as Quendor's quarry puts its holes back (API.md section 4); the search itself is
// cancelled, so the command takes no time.
export const content = { namespace: 'destest', objects: [], monsters: [] };

export function install(api) {
    api.on('cmd_before', async (name) => {
        if (name !== 'search') return true;
        const hero = api.hero();
        for (let x = hero.x + 1; x < hero.x + 8; x++) {
            const square = api.map.getmap(x, hero.y);
            if (square.typ_name !== 'room' || square.has_trap || !(await api.map.canSee(x, hero.y))) continue;
            await api.des.trap({ type: 'hole', coord: [x, hero.y], seen: true });
            await api.pline(`A hole opens at ${x},${hero.y}.`);
            return false;
        }
        await api.pline('No square for a hole.');
        return false;
    });
}
