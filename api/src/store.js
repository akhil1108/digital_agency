// Durable JSON-file store for proposed actions and the audit log. One file per collection,
// written atomically (temp file + rename). Point DATA_DIR at a persistent volume in the cloud.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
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
    async update(name, id, patch) {
      const rows = await load(name), i = rows.findIndex(r => r.id === id);
      if (i < 0) return null;
      rows[i] = { ...rows[i], ...patch };
      await persist(name);
      return rows[i];
    },
  };
}
