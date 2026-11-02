// The owner's home: what waits for them, this week's posts, ad spend against the cap, and reviews.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { openStore } from '../src/store.js';
import { istWeek } from '../src/home.js';
import { fakePlatforms } from './fixtures.js';

const AGENT = 'agent-key-0123456789abcdefghij', OWNER = 'owner-key-acme-0123456789abcdef', OWNER_B = 'owner-key-beta-0123456789abcdef';
const NOW = new Date('2026-10-22T09:00:00Z'); // a Thursday, 14:30 in India

async function setup(opts = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'smat-home-'));
  const cfg = loadConfig({ API_KEY: AGENT, OWNER_KEY__ACME: OWNER, OWNER_KEY__BETA: OWNER_B, DATA_DIR: dir, META_ACCESS_TOKEN: 'm', GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's', GOOGLE_REFRESH_TOKEN: 'r' }, { clients: {
    acme: { name: 'Acme Foods', channels: ['instagram'], rules: {}, metaMonthlyCap: 100000, holdPct: 90, meta: { adAccountId: 'act_42' }, gbp: { accountId: 'accounts/1', locationId: 'locations/2' } },
    beta: { name: 'Beta', rules: {} },
  } });
  const app = await buildApp({ cfg, store: await openStore(dir), logger: false, now: () => NOW, fetchImpl: fakePlatforms(opts).fetchImpl });
  const call = (method, url, key, payload) => app.inject({ method, url, payload, headers: key ? { authorization: `Bearer ${key}` } : {} });
  return { call, cleanup: async () => { await app.close(); await rm(dir, { recursive: true, force: true }); } };
}

test('weeks run Monday to Sunday, India time', () => {
  const w = istWeek(NOW);
  assert.equal(w.from.toISOString(), '2026-10-18T18:30:00.000Z', 'Monday 19 Oct, 00:00 IST');
  assert.equal(w.to.toISOString(), '2026-10-25T18:29:59.999Z', 'Sunday 25 Oct, 23:59:59 IST');
  assert.equal(istWeek(new Date('2026-10-18T18:29:00Z')).from.toISOString(), '2026-10-11T18:30:00.000Z', 'Sunday 23:59 IST is still last week');
});

test("the owner's home: waiting items, this week's posts, ads against the cap, reviews", async () => {
  const { call, cleanup } = await setup();
  try {
    const add = async (text, when) => (await call('POST', '/v1/clients/acme/posts', AGENT, { channel: 'instagram', text, scheduled_for: when })).json();
    const a = await add('Fresh thali on Friday.', '2026-10-23T13:00:00+05:30');
    await add('HURRY!!! LAST CHANCE, BUY NOW!!!', '2026-10-23T18:00:00+05:30'); // held: never shown to the owner
    await add('Next week: monsoon specials.', '2026-10-27T13:00:00+05:30'); // next week
    const b = await add('Sunday brunch thali.', '2026-10-25T11:00:00+05:30');
    await call('POST', `/v1/clients/acme/posts/${b.id}/approve`, OWNER);
    await call('POST', '/v1/clients/acme/actions', AGENT, { type: 'meta.pause', target: 'A1', reason: 'test' });

    const h = (await call('GET', '/v1/clients/acme/home', OWNER)).json();
    assert.deepEqual(h.waiting, { posts: 2, changes: 1 });
    assert.deepEqual([h.posts.total, h.posts.awaiting, h.posts.approved], [2, 1, 1], 'this week only, no held posts');
    assert.deepEqual(h.posts.list.map(p => p.id), [a.id, b.id], 'in time order');
    assert.equal(h.posts.list[0].history, undefined);
    assert.equal(h.ads.connected, true);
    assert.equal(h.ads.cap, 100000);
    assert.ok(h.ads.spend > 0 && h.ads.pct === h.ads.spend / 100000);
    assert.equal(h.ads.leads, 40);
    assert.deepEqual([h.reviews.count, h.reviews.unanswered_low], [3, 1], 'R3 already has a reply');
    assert.equal(h.reviews.average.toFixed(2), '2.67');
    assert.equal(h.reviews.latest[0].reviewer, 'Dana');

    assert.equal((await call('GET', '/v1/clients/acme/home', OWNER_B)).statusCode, 404, "another owner's home is not found");
    const beta = (await call('GET', '/v1/clients/beta/home', OWNER_B)).json();
    assert.deepEqual([beta.ads.connected, beta.reviews.connected, beta.posts.total], [false, false, 0], 'nothing connected');
  } finally { await cleanup(); }
});

test('a failing platform shows in its own section', async () => {
  const { call, cleanup } = await setup({ gbpDown: true });
  try {
    const h = (await call('GET', '/v1/clients/acme/home', OWNER)).json();
    assert.equal(h.ads.connected, true);
    assert.ok(h.reviews.error, 'reviews say what went wrong');
  } finally { await cleanup(); }
});
