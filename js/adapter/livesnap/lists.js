// js/adapter/livesnap/lists.js: the engine's linked lists (a C `next` pointer in each record) as
// arrays and back. The export writes a list as the array of its records' ids; the import links
// the records it made in that order.

/** The records of the list that starts at `first`, following the field `next`: [] for none. */
export function listOf(first, next) {
    const records = [];
    for (let record = first; record; record = record[next]) records.push(record);
    return records;
}

/** Links `records` into a list in their order through the field `next`; returns its first record (null for none). */
export function linked(records, next) {
    records.forEach((record, i) => { record[next] = records[i + 1] ?? null; });
    return records[0] ?? null;
}
