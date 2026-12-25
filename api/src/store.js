// Durable JSON-file store for proposed actions and the audit log. One file per collection,
// written atomically (temp file + rename). Point DATA_DIR at a persistent volume in the cloud.

import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export async function openStore(dataDir) {
  await mkdir(dataDir, { recursive: true });
  const file = name => join(dataDir, `${name}.json`);
  const cache = {};
  let chain = Promise.resolve();

  async function load(name) {
    if (!cache[name]) {
      try { cache[name] = JSON.parse(await readFile(file(name), 'utf8')); } catch (e) {
        if (e.code !== 'ENOENT') throw e;
        cache[name] = [];
      }
    }
    return cache[name];
  }
  // Writes are serialized so concurrent requests can't interleave a read-modify-write.
  function persist(name) {
    chain = chain.then(async () => {
      const tmp = `${file(name)}.${randomUUID()}.tmp`;
      await writeFile(tmp, JSON.stringify(cache[name], null, 2));
      await rename(tmp, file(name));
    });
    return chain;
  }

  return {
    async list(name) { return [...(await load(name))]; },
    async get(name, id) { return (await load(name)).find(r => r.id === id) || null; },
    async insert(name, record) { (await load(name)).push(record); await persist(name); return record; },
    // Every collection, for backups: { name: rows }. Waits for pending writes so the copy is consistent.
    async dump() {
      await chain;
      const names = (await readdir(dataDir)).filter(f => /^[a-z][a-z0-9_-]*\.json$/.test(f)).map(f => f.slice(0, -5));
      return Object.fromEntries(await Promise.all(names.map(async n => [n, [...(await load(n))]])));
    },
    async update(name, id, patch) {
      const rows = await load(name), i = rows.findIndex(r => r.id === id);
      if (i < 0) return null;
      rows[i] = { ...rows[i], ...patch };
      await persist(name);
      return rows[i];
    },
  };
}

// Writes a backup (from dump) into an empty data directory, for a restore while the server is stopped.
export async function restoreInto(dataDir, collections) {
  await mkdir(dataDir, { recursive: true });
  if ((await readdir(dataDir)).some(f => f.endsWith('.json'))) throw new Error(`${dataDir} already holds data; restore into an empty directory`);
  for (const [name, rows] of Object.entries(collections)) {
    if (!/^[a-z][a-z0-9_-]*$/.test(name) || !Array.isArray(rows)) throw new Error(`not a backup: bad collection "${name}"`);
    await writeFile(join(dataDir, `${name}.json`), JSON.stringify(rows, null, 2));
  }
}
