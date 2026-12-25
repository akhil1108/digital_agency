#!/usr/bin/env node
// Restores a backup made with `team-api.mjs backup` into an EMPTY data directory, while the server is stopped.
//
//   node scripts/restore-backup.mjs <backup.json> <data dir>
//
// Then point DATA_DIR at that directory (or copy its files onto the server's volume) and start the server.
// Refuses a directory that already holds data, so a restore never overwrites anything.

import { readFileSync } from 'node:fs';
import { restoreInto } from '../api/src/store.js';

const [file, dir] = process.argv.slice(2);
if (!file || !dir) { console.error('usage: restore-backup.mjs <backup.json> <data dir>'); process.exit(1); }
let b;
try { b = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { console.error(`Can't read ${file}: ${e.message}`); process.exit(1); }
if (b?.kind !== 'smat-backup' || !b.collections) { console.error(`${file} is not a backup from team-api.mjs backup.`); process.exit(1); }
try { await restoreInto(dir, b.collections); } catch (e) { console.error(e.message); process.exit(1); }
console.log(`Restored the backup from ${b.at} into ${dir}: ${Object.entries(b.collections).map(([k, v]) => `${k} ${v.length}`).join(', ')}.`);
