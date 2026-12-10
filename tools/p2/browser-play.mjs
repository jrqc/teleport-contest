// tools/p2/browser-play.mjs: plays the kit's worked example (phase2/example/session.json) through
// an adapter and returns every observation and every checkpoint export. Plain JavaScript with no
// imports, so that tools/p2/browser-check.mjs runs this same file in Node and in a browser.
//
// `input` is what browser-check.mjs prepares from the kit, as phase2/run-example.mjs does:
//   segments: [{ config, load, keys }]: each segment's launch config (an import's is its record's,
//     or the segment's own), its modules' files read from the kit; `load` names the record a
//     segment imports, null for a new game;
//   checkpoints: [{ boundary, record }]: where the example exports;
//   records: { name: record }: the kit's Livesnap records.

/** A localStorage-shaped store, as the kit's runner gives each launch (run-example.mjs sessionStorage()). */
function memoryStorage() {
    const values = new Map();
    return Object.freeze({
        getItem: (key) => (values.has(String(key)) ? values.get(String(key)) : null),
        setItem: (key, value) => values.set(String(key), String(value)),
        removeItem: (key) => values.delete(String(key)),
        key: (index) => [...values.keys()][index] ?? null,
        get length() { return values.size; },
    });
}

/**
 * Plays every segment in order, as run-example.mjs main() does: new games share one store, an
 * import starts with an empty one. Returns { observations, exports: { boundary: record }, ms, error }:
 * ms the milliseconds each segment took, error the first exception's stack (the play stops there)
 * or null.
 */
export async function playExample(adapter, { segments, checkpoints, records }) {
    const exportAt = new Map(checkpoints.map((checkpoint) => [checkpoint.boundary, checkpoint.record]));
    const shared = memoryStorage();
    const observations = [];
    const exports = {};
    const ms = [];
    let boundary = 0;
    const reached = async (session, observation) => {
        observations.push(observation);
        if (exportAt.has(boundary)) exports[boundary] = await session.exportLivesnap();
        boundary++;
    };
    try {
        for (const { config, load, keys } of segments) {
            const started = performance.now();
            const { session, observation } = load
                ? await adapter.importLivesnap(structuredClone(records[load]), config, { storage: memoryStorage() })
                : await adapter.createSession(config, { storage: shared });
            try {
                await reached(session, observation);
                for (const key of keys) await reached(session, await session.step(key));
            } finally {
                await session.close();
            }
            ms.push(Math.round(performance.now() - started));
        }
        return { observations, exports, ms, error: null };
    } catch (error) {
        return { observations, exports, ms, error: String(error?.stack ?? error) };
    }
}
