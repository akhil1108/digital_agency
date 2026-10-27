#!/usr/bin/env node
// Writes board/data/live.js (real account data, per client) for the board to read, from one of two sources:
//
//   API_URL=https://... API_KEY=... node scripts/sync-live-data.mjs              # integrations API: every client (Meta + GBP)
//   WINDSOR_API_KEY=... node scripts/sync-live-data.mjs [--client <slug>]        # Windsor.ai: one client's Meta account
//
// API_URL wins when both are set. The agent API_KEY is enough: this only reads. Keys live in the environment or
// the repo's .env (gitignored). The output is gitignored too: real account data stays on your machine.
// Windsor key: https://onboard.windsor.ai (Account → API key). Node 18+, no dependencies.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ROOT, loadClients } from './clients.mjs';

const OUT = join(ROOT, 'board', 'data', 'live.js');
const WINDSOR = 'https://connectors.windsor.ai';

loadDotEnv();
const args = process.argv.slice(2);
const ci = args.indexOf('--client');
const only = ci >= 0 ? args[ci + 1] : null;

if (process.env.API_URL) {
  const get = async path => {
    const res = await fetch(new URL(path, process.env.API_URL), { headers: { Authorization: `Bearer ${process.env.API_KEY || ''}` } });
    if (!res.ok) fail(`Integrations API responded ${res.status} for ${path}: ${(await res.text()).slice(0, 200)}. Nothing was written.`);
    return res.json();
  };
  const { clients } = await get('/v1/clients');
  const wanted = clients.filter(c => !only || c.slug === only);
  if (!wanted.length) fail(only ? `The API has no client "${only}".` : 'The API has no clients yet (run scripts/build-clients.mjs and redeploy).');
  const live = readLive();
  for (const c of wanted) {
    const data = await get(`/v1/clients/${encodeURIComponent(c.slug)}/board-data?fresh=true`);
    live.clients[c.slug] = data;
    for (const p of ['meta', 'gbp']) if (data[p]?.error) console.warn(`${c.slug} ${p}: ${data[p].error}`);
    console.log(`${c.slug}: meta ${data.meta ? (data.meta.error ? 'error' : 'ok') : 'off'}, gbp ${data.gbp ? (data.gbp.error ? 'error' : 'ok') : 'off'}`);
  }
  writeLive(live);
  console.log(`Wrote ${OUT}.`);
  process.exit(0);
}

const KEY = process.env.WINDSOR_API_KEY;
if (!KEY) fail('Set API_URL + API_KEY, or WINDSOR_API_KEY (environment or .env). Nothing was written.');
const { clients, errors } = loadClients();
const client = only ? clients.find(c => c.slug === only) : clients.length === 1 ? clients[0] : null;
if (!client) fail(only ? `No client "${only}".${errors.length ? '\n' + errors.join('\n') : ''}` : clients.length ? `Several clients; pass --client <slug> (${clients.map(c => c.slug).join(', ')}).` : 'No clients yet. Run /onboard first.');
const account = (client.accounts?.meta?.adAccountId || '').replace(/^act_/, '');

// Field IDs come from Windsor's field list; keep them in step with what the board's real-data panel reads.
const META_CAMPAIGN_FIELDS = ['account_id', 'account_name', 'account_currency', 'campaign', 'campaign_status', 'spend', 'impressions', 'reach', 'clicks', 'ctr', 'actions_lead'];
const META_AD_DAILY_FIELDS = ['account_id', 'date', 'ad_name', 'adset_name', 'spend', 'impressions', 'frequency', 'ctr'];

const today = new Date();
const iso = d => d.toISOString().slice(0, 10);
const daysAgo = n => { const d = new Date(today); d.setUTCDate(d.getUTCDate() - n); return d; };
const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));

// A Windsor key can see several ad accounts; keep only this client's (from its profile), when it names one.
const mine = rows => account ? rows.filter(r => String(r.account_id) === account) : rows;
const campaigns = mine(await pull('facebook', META_CAMPAIGN_FIELDS, { date_from: iso(monthStart), date_to: iso(today) }));
const adsDaily = mine(await pull('facebook', META_AD_DAILY_FIELDS, { date_from: iso(daysAgo(13)), date_to: iso(today) }));
if (!account) console.warn(`${client.slug} has no accounts.meta.adAccountId in its profile, so every account the Windsor key can see is included.`);

const first = campaigns[0] || {};
const live = readLive();
live.clients[client.slug] = {
  client: client.slug, name: client.name, fetchedAt: new Date().toISOString(), source: 'Windsor.ai',
  meta: {
    account: { id: first.account_id || account || null, name: first.account_name || null },
    currency: first.account_currency || client.budget?.currency || 'INR',
    monthToDate: { from: iso(monthStart), to: iso(today), campaigns: campaigns.map(({ account_id, account_name, account_currency, ...c }) => c) },
    adsDaily: { from: iso(daysAgo(13)), to: iso(today), rows: adsDaily.map(({ account_id, ...r }) => r) },
  },
  gbp: null,
};
writeLive(live);
console.log(`Wrote ${OUT}: ${client.slug}, ${campaigns.length} campaigns, ${adsDaily.length} ad-day rows.`);

// Keep other clients' data when updating one.
function readLive() {
  try {
    if (existsSync(OUT)) {
      const t = readFileSync(OUT, 'utf8'), d = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
      if (d && d.clients) return { fetchedAt: new Date().toISOString(), clients: d.clients };
    }
  } catch {}
  return { fetchedAt: new Date().toISOString(), clients: {} };
}
function writeLive(data) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `// Generated by scripts/sync-live-data.mjs — do not edit by hand.\nwindow.LIVE_DATA = ${JSON.stringify(data, null, 2)};\n`);
}
async function pull(connector, fields, params) {
  const url = new URL(`${WINDSOR}/${connector}`);
  url.search = new URLSearchParams({ api_key: KEY, fields: fields.join(','), ...params }).toString();
  const res = await fetch(url);
  if (!res.ok) fail(`${connector}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  const rows = Array.isArray(body) ? body : body.data;
  if (!Array.isArray(rows)) fail(`${connector}: unexpected response ${JSON.stringify(body).slice(0, 200)}`);
  return rows;
}
function fail(msg) { console.error(msg); process.exit(1); }
function loadDotEnv() {
  try {
    for (const line of readFileSync(join(ROOT, '.env'), 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  } catch {}
}
