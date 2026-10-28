// Loads and validates every client profile in clients/<slug>/profile.json.
// Used by build-clients.mjs, the other scripts and the tests. No dependencies.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateProfile as validate } from '../api/src/profile.js';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PACK_DIR = join(ROOT, 'api', 'packs');

// TikTok is not available in India, so it is never a channel.
export { CHANNEL_IDS as CHANNELS } from '../api/src/channels.js';
export { rulesConfig } from '../api/src/profile.js';

export function packIds() {
  return readdirSync(PACK_DIR).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
}

export function validateProfile(p, slugFromDir) {
  return validate(p, { slugFromDir, packIds: packIds() });
}

export function loadClients({ dir = join(ROOT, 'clients') } = {}) {
  if (!existsSync(dir)) return { clients: [], errors: [] };
  const clients = [], errors = [];
  for (const slug of readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort()) {
    const file = join(dir, slug, 'profile.json');
    if (!existsSync(file)) { errors.push(`${slug}: missing profile.json (run /onboard)`); continue; }
    let p;
    try { p = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { errors.push(`${slug}: profile.json is not valid JSON (${e.message})`); continue; }
    const problems = validateProfile(p, slug);
    if (problems.length) { errors.push(...problems.map(m => `${slug}: ${m}`)); continue; }
    clients.push(p);
  }
  return { clients, errors };
}
