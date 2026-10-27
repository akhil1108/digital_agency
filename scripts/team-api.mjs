#!/usr/bin/env node
// The agents' way into the integrations API (api/), for one client at a time. Reads and proposes with the
// agency's agent key; it has no approve or reject command, by design: only the client's owner approves, on /approve.
//
//   node scripts/team-api.mjs [--client <slug>] check "<text>"     # voice gate + lead check, offline, no API needed
//   node scripts/team-api.mjs clients
//   node scripts/team-api.mjs [--client <slug>] signals             # signals + findings, fresh from the platforms
//   node scripts/team-api.mjs [--client <slug>] board-data
//   node scripts/team-api.mjs [--client <slug>] actions [status]    # e.g. pending, rejected, dry_run, executed, failed
//   node scripts/team-api.mjs [--client <slug>] action <id>
//   node scripts/team-api.mjs [--client <slug>] propose '<json>'    # or: propose - < proposal.json
//
// --client can be left out when there is exactly one client. API_URL and API_KEY (the agent key) come from the
// environment or the repo's .env; `check` reads clients/<slug>/profile.json instead. Prints JSON.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, loadClients, rulesConfig } from './clients.mjs';

const USAGE = 'usage: team-api.mjs [--client <slug>] check <text> | clients | signals | board-data | actions [status] | action <id> | propose <json|->';

loadDotEnv();
const args = process.argv.slice(2);
let slug = null;
const ci = args.indexOf('--client');
if (ci >= 0) { slug = args[ci + 1]; args.splice(ci, 2); if (!slug) fail(USAGE); }
const [cmd, ...rest] = args;
const arg = rest.join(' ');
if (!cmd) fail(USAGE);
if (['approve', 'reject'].includes(cmd)) fail("Only the client's owner approves or rejects, on the /approve page. Propose the change and stop.");

if (cmd === 'check') {
  // Offline: the same rules the API and the board run, built from the client's profile.
  if (!arg) fail(USAGE);
  const { rulesFor } = await import(join(ROOT, 'api', 'src', 'voice.js'));
  const { clients, errors } = loadClients();
  const profile = pick(clients.map(c => ({ slug: c.slug, name: c.name, c })), errors).c;
  const rules = rulesFor(rulesConfig(profile));
  console.log(JSON.stringify({ client: profile.slug, voice: rules.checkVoice(arg), lead: rules.leadSignals(arg) }, null, 2));
  process.exit(0);
}

const { API_URL, API_KEY } = process.env;
if (!API_URL || !API_KEY) fail('Set API_URL and API_KEY (the agent key) in the environment or .env.');
const who = await call('GET', '/v1/whoami', undefined, true);
if (who.role !== 'agent') fail("API_KEY must be the agency's agent key. Never use an owner key here.");
if (cmd === 'clients') { console.log(JSON.stringify(who.clients, null, 2)); process.exit(0); }

const client = pick(who.clients, []).slug;
const base = `/v1/clients/${encodeURIComponent(client)}`;
const routes = {
  signals: () => call('GET', `${base}/signals?fresh=true`),
  'board-data': () => call('GET', `${base}/board-data?fresh=true`),
  actions: () => call('GET', `${base}/actions` + (arg ? `?status=${encodeURIComponent(arg)}` : '')),
  action: () => arg ? call('GET', `${base}/actions/${encodeURIComponent(arg)}`) : fail(USAGE),
  propose: () => {
    if (!arg) fail(USAGE);
    let body;
    try { body = JSON.parse(arg === '-' ? readFileSync(0, 'utf8') : arg); } catch (e) { fail(`proposal is not valid JSON: ${e.message}`); }
    return call('POST', `${base}/actions`, body);
  },
};
if (!routes[cmd]) fail(USAGE);
console.log(JSON.stringify(await routes[cmd](), null, 2));

// The client this run is for: --client, or the only one there is.
function pick(list, errors) {
  if (slug) return list.find(c => c.slug === slug) || fail(`No client "${slug}". Have: ${list.map(c => c.slug).join(', ') || 'none'}${errors.length ? `\n${errors.join('\n')}` : ''}`);
  if (list.length === 1) return list[0];
  fail(list.length ? `Several clients; pass --client <slug> (${list.map(c => c.slug).join(', ')}).` : `No clients yet. Run /onboard first.${errors.length ? `\n${errors.join('\n')}` : ''}`);
}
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
