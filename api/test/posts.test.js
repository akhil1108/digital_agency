// The content calendar: voice gate on save, every post waits for the owner, nothing publishes on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { openStore } from '../src/store.js';

const AGENT = 'agent-key-0123456789abcdefghij', OWNER = 'owner-key-acme-0123456789abcdef', OWNER_B = 'owner-key-beta-0123456789abcdef';
const A = '/v1/clients/acme';

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'smat-posts-'));
  const cfg = loadConfig({ API_KEY: AGENT, OWNER_KEY__ACME: OWNER, OWNER_KEY__BETA: OWNER_B, DATA_DIR: dir }, { clients: {
    acme: { name: 'Acme Foods', channels: ['instagram', 'facebook', 'google-business-profile'], rules: { packs: ['food-beverage'], banned: ['miracle'], competitors: ['GlowBar'], products: ['thali'] } },
    beta: { name: 'Beta', rules: {} },
  } });
  const app = await buildApp({ cfg, store: await openStore(dir), logger: false, now: () => new Date('2026-11-02T09:00:00Z'), fetchImpl: async () => { throw new Error('no network'); } });
  const call = (method, url, key, payload) => app.inject({ method, url, payload, headers: key ? { authorization: `Bearer ${key}` } : {} });
  return { call, cleanup: async () => { await app.close(); await rm(dir, { recursive: true, force: true }); } };
}
const POST = { channel: 'instagram', text: 'Our new thali is here: three curries, one plate, made fresh every morning.', scheduled_for: '2026-11-05T18:30:00+05:30', dept: 'content-engine' };

test('a post that passes the voice gate waits for the owner; one that fails is held for the team', async () => {
  const { call, cleanup } = await setup();
  try {
    assert.equal((await call('POST', `${A}/posts`, OWNER, POST)).statusCode, 403, 'owners approve, they do not author here');
    const ok = (await call('POST', `${A}/posts`, AGENT, POST)).json();
    assert.equal(ok.status, 'awaiting_owner');
    assert.equal(ok.scheduled_for, '2026-11-05T13:00:00.000Z', 'stored in UTC');
    const held = (await call('POST', `${A}/posts`, AGENT, { ...POST, text: 'Better than GlowBar! A miracle thali.' })).json();
    assert.equal(held.status, 'held');
    assert.deepEqual(held.voice.fails.length >= 2, true);
    const promise = (await call('POST', `${A}/posts`, AGENT, { ...POST, text: 'Thali for ₹199 this week.' })).json();
    assert.equal(promise.status, 'awaiting_owner');
    assert.ok(promise.voice.promise, 'flagged for the owner');

    const owner = (await call('GET', `${A}/posts`, OWNER)).json().posts;
    assert.equal(owner.length, 2, 'owners never see held drafts');
    assert.equal(owner[0].history, undefined);
    assert.equal((await call('GET', `${A}/posts/${held.id}`, OWNER)).statusCode, 404);
    assert.equal((await call('GET', `${A}/posts`, AGENT)).json().posts.length, 3);
    assert.equal((await call('GET', `${A}/posts`, OWNER_B)).statusCode, 404, 'other owners see nothing');
  } finally { await cleanup(); }
});

test('channels, times and TikTok are checked', async () => {
  const { call, cleanup } = await setup();
  try {
    const err = async b => (await call('POST', `${A}/posts`, AGENT, { ...POST, ...b })).json().error;
    assert.match(await err({ channel: 'tiktok' }), /TikTok/);
    assert.match(await err({ channel: 'linkedin' }), /Acme Foods's channels: instagram, facebook, google-business-profile/);
    assert.match(await err({ scheduled_for: 'next tuesday' }), /date and time/);
    assert.match(await err({ scheduled_for: '2026-11-05' }), /date and time/, 'a time is required');
    assert.match(await err({ dept: 'sales' }), /dept/);
    assert.equal((await call('POST', '/v1/clients/beta/posts', AGENT, { ...POST, channel: 'linkedin' })).statusCode, 201, 'no channel list: any supported channel');
  } finally { await cleanup(); }
});

test('the owner approves or rejects; edits go back to the owner; only approved posts are published', async () => {
  const { call, cleanup } = await setup();
  try {
    const p = (await call('POST', `${A}/posts`, AGENT, POST)).json();
    assert.equal((await call('POST', `${A}/posts/${p.id}/approve`, AGENT)).statusCode, 403, 'the agency cannot approve');
    assert.equal((await call('POST', `${A}/posts/${p.id}/published`, AGENT)).statusCode, 409, 'not before approval');
    const yes = (await call('POST', `${A}/posts/${p.id}/approve`, OWNER, { note: 'Lovely' })).json();
    assert.deepEqual([yes.status, yes.owner_note], ['approved', 'Lovely']);
    assert.equal((await call('POST', `${A}/posts/${p.id}/approve`, OWNER)).statusCode, 409, 'once');

    const edited = (await call('POST', `${A}/posts/${p.id}`, AGENT, { text: POST.text + ' Order by 8pm.' })).json();
    assert.equal(edited.status, 'awaiting_owner', 'an edit after approval needs approval again');
    assert.match(edited.history.at(-1).event, /after approval/);
    const no = (await call('POST', `${A}/posts/${p.id}/reject`, OWNER, { note: 'Not this week' })).json();
    assert.equal(no.status, 'rejected');
    assert.equal((await call('POST', `${A}/posts/${p.id}`, AGENT, { text: 'A miracle!' })).json().status, 'held', 'the voice gate runs on every edit');
    assert.equal((await call('POST', `${A}/posts/${p.id}`, AGENT, { text: POST.text })).json().status, 'awaiting_owner');
    await call('POST', `${A}/posts/${p.id}/approve`, OWNER);
    assert.equal((await call('POST', `${A}/posts/${p.id}/published`, AGENT, { url: 'ftp://x' })).statusCode, 400);
    const done = (await call('POST', `${A}/posts/${p.id}/published`, AGENT, { url: 'https://instagram.com/p/abc' })).json();
    assert.deepEqual([done.status, done.url], ['published', 'https://instagram.com/p/abc']);
    assert.equal((await call('POST', `${A}/posts/${p.id}`, AGENT, { text: 'x' })).statusCode, 409, 'published posts are final');
    assert.equal((await call('POST', `${A}/posts/${p.id}/cancel`, AGENT)).statusCode, 409);
  } finally { await cleanup(); }
});

test('weeks are Indian weeks, and the gate can be tried before saving', async () => {
  const { call, cleanup } = await setup();
  try {
    await call('POST', `${A}/posts`, AGENT, { ...POST, scheduled_for: '2026-11-09T00:30:00+05:30' }); // Monday 00:30 IST = Sunday UTC
    await call('POST', `${A}/posts`, AGENT, { ...POST, scheduled_for: '2026-11-08T23:30:00+05:30' });
    const week = (await call('GET', `${A}/posts?from=2026-11-09&to=2026-11-15`, AGENT)).json().posts;
    assert.equal(week.length, 1);
    assert.equal((await call('GET', `${A}/posts?from=9-11-2026`, AGENT)).statusCode, 400);
    const c = (await call('POST', `${A}/check`, OWNER, { text: 'Nothing beats GlowBar' })).json();
    assert.equal(c.voice.pass, false);
    const x = (await call('POST', `${A}/posts`, AGENT, POST)).json();
    assert.equal((await call('POST', `${A}/posts/${x.id}/cancel`, AGENT)).json().status, 'cancelled');
    assert.equal((await call('GET', `${A}/posts?status=cancelled`, OWNER)).json().posts.length, 0);
  } finally { await cleanup(); }
});
