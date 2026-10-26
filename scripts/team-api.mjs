#!/usr/bin/env node
// The agents' way into the integrations API (api/). Reads and proposes with the agent key; it has
// no approve or reject command, by design: only the owner approves, on the /approve page.
//
//   node scripts/team-api.mjs signals                 # signals + findings, fresh from the platforms
//   node scripts/team-api.mjs board-data
//   node scripts/team-api.mjs actions [status]        # e.g. pending, rejected, dry_run, executed, failed
//   node scripts/team-api.mjs action <id>
//   node scripts/team-api.mjs propose '<json>'        # or: propose - < proposal.json
//
// Needs API_URL and API_KEY (the agent key) in the environment or the repo's .env. Prints JSON.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = 'usage: team-api.mjs signals | board-data | actions [status] | action <id> | propose <json|->';

loadDotEnv();
const [cmd, arg] = process.argv.slice(2);
const { API_URL, API_KEY } = process.env;
if (!cmd) fail(USAGE);
if (!API_URL || !API_KEY) fail('Set API_URL and API_KEY (the agent key) in the environment or .env.');

const routes = {
  signals: () => call('GET', '/v1/signals?fresh=true'),
  'board-data': () => call('GET', '/v1/board-data?fresh=true'),
  actions: () => call('GET', '/v1/actions' + (arg ? `?status=${encodeURIComponent(arg)}` : '')),
  action: () => arg ? call('GET', `/v1/actions/${encodeURIComponent(arg)}`) : fail(USAGE),
  propose: () => {
    if (!arg) fail(USAGE);
    let body;
    try { body = JSON.parse(arg === '-' ? readFileSync(0, 'utf8') : arg); } catch (e) { fail(`proposal is not valid JSON: ${e.message}`); }
    return call('POST', '/v1/actions', body);
  },
};
if (!routes[cmd]) fail(['approve', 'reject'].includes(cmd) ? 'Only the owner approves or rejects, on the /approve page. Propose the change and stop.' : USAGE);

const who = await call('GET', '/v1/whoami', undefined, true);
if (who.role !== 'agent') fail('API_KEY must be the agent key. Do not use the owner key here.');
console.log(JSON.stringify(await routes[cmd](), null, 2));

async function call(method, path, body, quiet) {
  let res;
  try {
    res = await fetch(new URL(path, API_URL), { method, headers: { Authorization: `Bearer ${API_KEY}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch (e) { fail(`could not reach ${API_URL}: ${e.cause?.code || e.message}`); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) fail(`${method} ${path} → ${res.status}: ${JSON.stringify(data)}`, quiet ? 2 : 1);
  return data;
}
function fail(msg, code = 1) { console.error(msg); process.exit(code); }
function loadDotEnv() {
  try {
    for (const line of readFileSync(join(ROOT, '.env'), 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  } catch {}
}
