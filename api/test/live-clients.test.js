// Clients activated from the agency console: no import, no redeploy, owner key issued once and kept as a hash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { openStore } from '../src/store.js';

const AGENT = 'agent-key-0123456789abcdefghij', OWNER = 'owner-key-acme-0123456789abcdef';
const ANSWERS = {
  name: 'Sunrise Dental', description: 'Family dental clinic in Pune.', packs: ['health-beauty-wellness'],
  products: [{ name: 'Teeth cleaning' }], gbpAccount: '11', gbpLocation: '22', competitors: [{ name: 'SmileCare' }], channels: ['instagram', 'google-business-profile'],
  never: ['painless guaranteed'], metaCap: 15000, metaAdAccount: 'act_777', contactName: 'Dr. Mehta', contactEmail: 'dr@sunrise.example.in', confirm: true,
};

async function setup({ dir, clients = { acme: { name: 'Acme', rules: {} } }, env = {} } = {}) {
  dir ||= await mkdtemp(join(tmpdir(), 'smat-live-'));
  const cfg = loadConfig({ API_KEY: AGENT, OWNER_KEY__ACME: OWNER, DATA_DIR: dir, PUBLIC_URL: 'https://api.example.in', META_ACCESS_TOKEN: 'shared', GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's', GOOGLE_REFRESH_TOKEN: 'r', ...env }, { clients });
  const app = await buildApp({ cfg, store: await openStore(dir), logger: false, now: () => new Date('2026-11-01T09:00:00Z'), fetchImpl: async () => { throw new Error('no network'); } });
  const call = (method, url, key, payload) => app.inject({ method, url, payload, headers: key ? { authorization: `Bearer ${key}` } : {} });
  return { dir, app, call, close: () => app.close(), cleanup: async () => { await app.close(); await rm(dir, { recursive: true, force: true }); } };
}
async function sentForm(call, answers = ANSWERS) {
  const { id, url } = (await call('POST', '/v1/onboarding/invites', AGENT, { label: answers.name })).json();
  const r = await call('POST', '/onboard/api', url.split('#')[1], { answers, submit: true });
  assert.equal(r.statusCode, 200, r.body);
  return id;
}

test('activating a sent form makes a working client at once, with its own owner key', async () => {
  const s = await setup();
  try {
    const id = await sentForm(s.call);
    assert.equal((await s.call('POST', `/v1/onboarding/${id}/activate`, OWNER)).statusCode, 403, 'owners cannot activate');
    const r = await s.call('POST', `/v1/onboarding/${id}/activate`, AGENT, {});
    assert.equal(r.statusCode, 201, r.body);
    const { client, owner_key: key, approve_url } = r.json();
    assert.equal(client.slug, 'sunrise-dental');
    assert.equal(client.live, true);
    assert.equal(client.ownerKey, 'issued');
    assert.equal(client.platforms.meta, true, 'shared Meta token + the ad account from the form');
    assert.match(key, /^own_[\w-]{43}$/);
    assert.equal(approve_url, 'https://api.example.in/approve');

    const who = (await s.call('GET', '/v1/whoami', key)).json();
    assert.deepEqual([who.role, who.client, who.clients.map(c => c.slug)], ['owner', 'sunrise-dental', ['sunrise-dental']]);
    assert.equal((await s.call('GET', '/v1/clients/sunrise-dental/actions', key)).statusCode, 200);
    assert.equal((await s.call('GET', '/v1/clients/acme/actions', key)).statusCode, 404, 'and nothing else');
    assert.equal((await s.call('GET', '/v1/clients/sunrise-dental/actions', OWNER)).statusCode, 404, "other owners can't see it");
    assert.deepEqual((await s.call('GET', '/v1/clients', AGENT)).json().clients.map(c => c.slug).sort(), ['acme', 'sunrise-dental']);
    assert.equal((await s.call('GET', '/health')).json().clients, 2);

    // Its own voice rules from the form: the never-list and the competitor.
    const post = summary => s.call('POST', '/v1/clients/sunrise-dental/actions', AGENT, { type: 'gbp.create_post', params: { summary }, reason: 'test' });
    assert.equal((await post('Better than SmileCare, and painless guaranteed.')).statusCode, 422, 'competitor and never-list are held');
    assert.equal((await post('Our clinic is open on Sundays now.')).statusCode, 201);

    const onb = (await s.call('GET', `/v1/onboarding/${id}`, AGENT)).json();
    assert.deepEqual([onb.status, onb.client], ['imported', 'sunrise-dental']);
    assert.equal((await s.call('POST', `/v1/onboarding/${id}/activate`, AGENT)).statusCode, 409, 'once only');

    const p = (await s.call('GET', '/v1/clients/sunrise-dental/profile', AGENT)).json();
    assert.equal(p.profile.voice.never[0], 'painless guaranteed');
    assert.equal((await s.call('GET', '/v1/clients/acme/profile', AGENT)).statusCode, 404, 'repo clients keep their profile in the repo');

    const raw = await readFile(join(s.dir, 'clients.json'), 'utf8');
    assert.ok(!raw.includes(key), 'the key itself is never stored');
  } finally { await s.cleanup(); }
});

test('slugs never collide, and can be chosen', async () => {
  const s = await setup();
  try {
    const id = await sentForm(s.call, { ...ANSWERS, name: 'Acme' });
    const clash = await s.call('POST', `/v1/onboarding/${id}/activate`, AGENT, {});
    assert.equal(clash.statusCode, 409);
    assert.equal(clash.json().slug, 'acme');
    assert.equal((await s.call('POST', `/v1/onboarding/${id}/activate`, AGENT, { slug: 'Bad Slug' })).statusCode, 400);
    const ok = await s.call('POST', `/v1/onboarding/${id}/activate`, AGENT, { slug: 'acme-pune' });
    assert.equal(ok.statusCode, 201);
    assert.equal(ok.json().client.slug, 'acme-pune');
    const bare = await sentForm(s.call, { ...ANSWERS, name: 'No Ads Yet', metaAdAccount: '', gbpAccount: '', gbpLocation: '' });
    assert.deepEqual((await s.call('POST', `/v1/onboarding/${bare}/activate`, AGENT)).json().client.platforms, { meta: false, gbp: false }, 'no account ids, nothing connected');
  } finally { await s.cleanup(); }
});

test('a new owner key replaces the old one; keys from the environment are changed there', async () => {
  const s = await setup();
  try {
    const id = await sentForm(s.call);
    const first = (await s.call('POST', `/v1/onboarding/${id}/activate`, AGENT)).json().owner_key;
    assert.equal((await s.call('POST', '/v1/clients/sunrise-dental/owner-key', first)).statusCode, 403, 'not by the owner');
    const second = (await s.call('POST', '/v1/clients/sunrise-dental/owner-key', AGENT)).json().owner_key;
    assert.notEqual(first, second);
    assert.equal((await s.call('GET', '/v1/whoami', first)).statusCode, 401, 'the old key stops at once');
    assert.equal((await s.call('GET', '/v1/whoami', second)).json().client, 'sunrise-dental');
    assert.equal((await s.call('POST', '/v1/clients/acme/owner-key', AGENT)).statusCode, 409);
  } finally { await s.cleanup(); }
});

test('live clients survive a restart, and keep their key once synced into the repo', async () => {
  const s = await setup();
  const id = await sentForm(s.call);
  const key = (await s.call('POST', `/v1/onboarding/${id}/activate`, AGENT)).json().owner_key;
  await s.close();
  const again = await setup({ dir: s.dir });
  try {
    assert.equal((await again.call('GET', '/v1/whoami', key)).json().client, 'sunrise-dental', 'restart');
  } finally { await again.close(); }
  // After `team-api.mjs sync` + build + redeploy, the client is in clients.json too, without OWNER_KEY__ in env.
  const synced = await setup({ dir: s.dir, clients: { acme: { name: 'Acme', rules: {} }, 'sunrise-dental': { name: 'Sunrise Dental (repo)', rules: { packs: ['general'] } } } });
  try {
    const who = (await synced.call('GET', '/v1/whoami', key)).json();
    assert.equal(who.client, 'sunrise-dental');
    assert.equal(who.clients[0].name, 'Sunrise Dental (repo)', "the repo's settings win");
    assert.deepEqual([who.clients[0].live, who.clients[0].inRepo], [true, true]);
  } finally { await synced.cleanup(); }
});
