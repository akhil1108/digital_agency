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
// Content calendar (every post is voice-checked on save and waits for the owner):
//   node scripts/team-api.mjs [--client <slug>] calendar [YYYY-MM-DD [YYYY-MM-DD]]   # this week, or a range
//   node scripts/team-api.mjs [--client <slug>] post '<json>'       # {channel, text, scheduled_for, dept?, product?, media?, note?}
//   node scripts/team-api.mjs [--client <slug>] published <post id> [url]   # after posting an approved item
//
// Onboarding (agency only):
//   node scripts/team-api.mjs invite ["<label>"] [--days 14]         # a link for the business to fill the form
//   node scripts/team-api.mjs onboarding                             # every invite and its status
//   node scripts/team-api.mjs submission <id>                        # the answers and the profile they make
//   node scripts/team-api.mjs import <id> [--force]                  # write clients/<slug>/profile.json from it
//   node scripts/team-api.mjs sync [--force]                         # copy clients activated in the console into clients/
//   node scripts/team-api.mjs backup [file]                          # everything the server stores, to backups/ (gitignored)
//
// Activating a client and issuing its owner key happen only in the agency console (/admin), by a person:
// owner keys never pass through this script.
//
// --client can be left out when there is exactly one client. API_URL and API_KEY (the agent key) come from the
// environment or the repo's .env; `check` reads clients/<slug>/profile.json instead. Prints JSON.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { ROOT, loadClients, rulesConfig } from './clients.mjs';

const USAGE = 'usage: team-api.mjs [--client <slug>] check <text> | clients | signals | board-data | actions [status] | action <id> | propose <json|->'
  + ' | calendar [from [to]] | post <json|-> | published <id> [url]'
  + ' | invite [label] [--days N] | onboarding | submission <id> | import <id> [--force] | sync [--force] | backup [file]';

loadDotEnv();
const args = process.argv.slice(2);
let slug = null;
const ci = args.indexOf('--client');
if (ci >= 0) { slug = args[ci + 1]; args.splice(ci, 2); if (!slug) fail(USAGE); }
const flag = name => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, name === '--force' ? 1 : 2); return v ?? true; };
const force = flag('--force') !== null, days = flag('--days');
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

// Onboarding: not tied to an existing client.
if (cmd === 'invite') {
  const r = await call('POST', '/v1/onboarding/invites', { ...(arg ? { label: arg } : {}), ...(days ? { days: +days } : {}) });
  console.log(JSON.stringify(r, null, 2));
  console.error(`\nSend this link to the business (it works until ${r.expires_at.slice(0, 10)}; anyone with it can fill the form):\n${r.url}`);
  process.exit(0);
}
// A full copy of the server's data. It holds clients' data and key hashes, so it is written readable by you only.
if (cmd === 'backup') {
  const b = await call('GET', '/v1/backup');
  const file = arg || join(ROOT, 'backups', `backup-${b.at.replace(/[:.]/g, '-')}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(b) + '\n', { mode: 0o600 });
  const counts = Object.entries(b.collections).map(([k, v]) => `${k} ${v.length}`).join(', ');
  console.log(`Wrote ${file} (${counts || 'empty'}).`);
  console.log('Keep it somewhere private: it holds every client\'s data. Restore with scripts/restore-backup.mjs.');
  process.exit(0);
}
if (cmd === 'onboarding') { console.log(JSON.stringify((await call('GET', '/v1/onboarding')).onboarding, null, 2)); process.exit(0); }
if (cmd === 'submission') { if (!arg) fail(USAGE); console.log(JSON.stringify(await call('GET', `/v1/onboarding/${encodeURIComponent(arg)}`), null, 2)); process.exit(0); }
// Clients activated in the console live on the server; this brings their profiles into the repo, where /onboard
// does the research and writes the Brand OS. Existing profiles are left alone unless --force.
if (cmd === 'sync') {
  const { clients } = await call('GET', '/v1/clients');
  const done = [];
  for (const c of clients.filter(c => c.live)) {
    const dir = join(ROOT, 'clients', c.slug), file = join(dir, 'profile.json');
    if (existsSync(file) && !force) { console.log(`${c.slug}: already in the repo (skip; --force replaces it)`); continue; }
    const r = await call('GET', `/v1/clients/${encodeURIComponent(c.slug)}/profile`);
    const p = { ...r.profile, sources: [{ url: 'onboarding form', fetchedAt: r.created_at.slice(0, 10), usedFor: `everything here (${r.onboarding_id})` }, ...(r.profile.sources || [])] };
    mkdirSync(join(dir, 'research'), { recursive: true });
    writeFileSync(file, JSON.stringify(p, null, 2) + '\n');
    if (r.onboarding_id) {
      const o = await call('GET', `/v1/onboarding/${encodeURIComponent(r.onboarding_id)}`);
      writeFileSync(join(dir, 'research', 'onboarding-form.json'), JSON.stringify({ id: o.id, submitted_at: o.submitted_at, answers: o.answers }, null, 2) + '\n');
    }
    done.push(c.slug);
    console.log(`${c.slug}: wrote clients/${c.slug}/profile.json`);
  }
  const { errors } = loadClients();
  if (errors.length) fail(`Some profiles have problems:\n${errors.join('\n')}`);
  console.log(done.length ? `Next, for each: /onboard --client <slug> (research + Brand OS), then node scripts/build-clients.mjs.` : 'Nothing new to sync.');
  process.exit(0);
}
if (cmd === 'import') {
  if (!arg) fail(USAGE);
  const r = await call('GET', `/v1/onboarding/${encodeURIComponent(arg)}`);
  if (r.status !== 'submitted' && !(r.status === 'imported' && force)) fail(`${arg} is ${r.status}; only a submitted form can be imported.`);
  const p = r.profile, dir = join(ROOT, 'clients', p.slug), file = join(dir, 'profile.json');
  if (existsSync(file) && !force) fail(`clients/${p.slug}/profile.json already exists. Pass --force to replace it (the old one is lost), or rename the slug.`);
  p.sources = [{ url: 'onboarding form', fetchedAt: r.submitted_at.slice(0, 10), usedFor: `everything here (${r.id})` }, ...(p.sources || [])];
  mkdirSync(join(dir, 'research'), { recursive: true });
  writeFileSync(file, JSON.stringify(p, null, 2) + '\n');
  writeFileSync(join(dir, 'research', 'onboarding-form.json'), JSON.stringify({ id: r.id, submitted_at: r.submitted_at, answers: r.answers }, null, 2) + '\n');
  const { errors } = loadClients();
  const mine = errors.filter(e => e.startsWith(`${p.slug}:`));
  if (mine.length) fail(`Wrote ${file}, but it has problems:\n${mine.join('\n')}`);
  if (r.status === 'submitted') await call('POST', `/v1/onboarding/${encodeURIComponent(r.id)}/imported`);
  console.log(`Wrote clients/${p.slug}/profile.json and research/onboarding-form.json from ${r.id}.`);
  console.log(`Next: /onboard --client ${p.slug} to research the website, products and competitors and write the Brand OS,`);
  console.log('then node scripts/build-clients.mjs.');
  process.exit(0);
}

const client = pick(who.clients, []).slug;
const base = `/v1/clients/${encodeURIComponent(client)}`;
const routes = {
  signals: () => call('GET', `${base}/signals?fresh=true`),
  'board-data': () => call('GET', `${base}/board-data?fresh=true`),
  actions: () => call('GET', `${base}/actions` + (arg ? `?status=${encodeURIComponent(arg)}` : '')),
  action: () => arg ? call('GET', `${base}/actions/${encodeURIComponent(arg)}`) : fail(USAGE),
  propose: () => call('POST', `${base}/actions`, json('proposal')),
  calendar: () => {
    // Default: this week, Monday to Sunday, India time.
    const ist = new Date(Date.now() + 5.5 * 3600e3), mon = new Date(ist); mon.setUTCDate(ist.getUTCDate() - ((ist.getUTCDay() + 6) % 7));
    const from = rest[0] || mon.toISOString().slice(0, 10);
    const to = rest[1] || new Date(Date.parse(from) + 6 * 864e5).toISOString().slice(0, 10);
    return call('GET', `${base}/posts?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  },
  post: () => call('POST', `${base}/posts`, json('post')),
  published: () => rest[0] ? call('POST', `${base}/posts/${encodeURIComponent(rest[0])}/published`, rest[1] ? { url: rest[1] } : {}) : fail(USAGE),
};
if (!routes[cmd]) fail(USAGE);
console.log(JSON.stringify(await routes[cmd](), null, 2));

function json(what) {
  if (!arg) fail(USAGE);
  try { return JSON.parse(arg === '-' ? readFileSync(0, 'utf8') : arg); } catch (e) { fail(`${what} is not valid JSON: ${e.message}`); }
}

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
