import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/server.js';
import { loadConfig, checkConfig } from '../src/config.js';
import { openStore } from '../src/store.js';
import { fakePlatforms } from './fixtures.js';

const AGENT = 'agent-key-0123456789abcdefghij';
const OWNER = 'owner-key-acme-0123456789abcdef';      // owner of client "acme"
const OWNER_B = 'owner-key-beta-0123456789abcdef';    // owner of client "beta"
const NOW = new Date('2026-10-22T09:00:00Z');
const A = '/v1/clients/acme', B = '/v1/clients/beta';

// Two clients: "acme" has Meta and Google connected and uses the food pack with a named competitor;
// "beta" has no platforms. Settings come from clients.json (generated from profiles); secrets from env.
const CLIENTS = cap => ({
  acme: { name: 'Acme Foods', rules: { packs: ['food-beverage'], banned: ['miracle'], competitors: ['GlowBar'], products: ['thali'] }, currency: 'INR', metaMonthlyCap: cap || 0, holdPct: 90, meta: { adAccountId: 'act_42' }, gbp: { accountId: 'accounts/1', locationId: 'locations/2' } },
  beta: { name: 'Beta Studio', rules: { packs: ['general'] }, meta: { adAccountId: '' }, gbp: {} },
});

async function setup(env = {}, opts = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'smat-api-'));
  const cfg = loadConfig({ API_KEY: AGENT, OWNER_KEY__ACME: OWNER, OWNER_KEY__BETA: OWNER_B, DATA_DIR: dir, META_ACCESS_TOKEN: 'm', GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's', GOOGLE_REFRESH_TOKEN: 'r', ...env }, { clients: CLIENTS(opts.cap) });
  const platforms = fakePlatforms(opts);
  const app = await buildApp({ cfg, fetchImpl: platforms.fetchImpl, store: await openStore(dir), logger: false, now: () => NOW });
  const call = (method, url, key, payload) => app.inject({ method, url, payload, headers: key ? { authorization: `Bearer ${key}` } : {} });
  return { app, call, platforms, cleanup: async () => { await app.close(); await rm(dir, { recursive: true, force: true }); } };
}

test('refuses to start without strong, distinct keys for the agency and every client', () => {
  assert.ok(checkConfig(loadConfig({}, { clients: {} })).length >= 1, 'agent key required');
  assert.deepEqual(checkConfig(loadConfig({ API_KEY: AGENT }, { clients: {} })), [], 'no clients yet is fine');
  const both = CLIENTS();
  assert.ok(checkConfig(loadConfig({ API_KEY: AGENT, OWNER_KEY__ACME: OWNER }, { clients: both })).some(p => p.includes('OWNER_KEY__BETA')), 'each client needs its owner key');
  assert.ok(checkConfig(loadConfig({ API_KEY: AGENT, OWNER_KEY__ACME: OWNER, OWNER_KEY__BETA: OWNER }, { clients: both })).some(p => p.includes('must differ')), 'owner keys are distinct');
  assert.ok(checkConfig(loadConfig({ API_KEY: AGENT, OWNER_KEY__ACME: AGENT, OWNER_KEY__BETA: OWNER_B }, { clients: both })).some(p => p.includes('must differ from API_KEY')));
  assert.deepEqual(checkConfig(loadConfig({ API_KEY: AGENT, OWNER_KEY__ACME: OWNER, OWNER_KEY__BETA: OWNER_B }, { clients: both })), []);
  assert.equal(loadConfig({}, { clients: {} }).dryRun, true, 'dry run is on unless explicitly turned off');
  const c = loadConfig({ META_ACCESS_TOKEN: 'shared', META_ACCESS_TOKEN__ACME: 'own' }, { clients: both }).clients;
  assert.equal(c.acme.meta.accessToken, 'own', 'per-client token wins');
  assert.equal(c.acme.meta.adAccountId, '42');
  assert.equal(c.beta.meta.enabled, false, 'no ad account, no Meta');
});

test('health is public, everything under /v1 needs a key', async () => {
  const { call, cleanup } = await setup();
  try {
    const health = (await call('GET', '/health')).json();
    assert.deepEqual(health, { ok: true, dryRun: true, clients: 2 }, 'no client names on the public health check');
    assert.equal((await call('GET', `${A}/board-data`)).statusCode, 401);
    assert.equal((await call('GET', `${A}/board-data`, 'wrong-key-0123456789abcdefgh')).statusCode, 401);
  } finally { await cleanup(); }
});

test('board data is normalized to the live.js shape', async () => {
  const { call, cleanup } = await setup();
  try {
    const d = (await call('GET', `${A}/board-data`, AGENT)).json();
    assert.equal(d.meta.account.name, 'Test Account');
    assert.equal(d.meta.currency, 'INR');
    assert.equal(d.meta.monthToDate.from, '2026-10-01');
    assert.equal(d.meta.monthToDate.campaigns.length, 2, 'follows pagination');
    const c1 = d.meta.monthToDate.campaigns.find(c => c.campaign_id === 'C1');
    assert.equal(c1.ctr, 0.01, 'ctr becomes a fraction');
    assert.equal(c1.actions_lead, 10);
    assert.equal(c1.campaign_status, 'ACTIVE');
    assert.equal(d.meta.monthToDate.campaigns.find(c => c.campaign_id === 'C2').actions_lead, 30);
    assert.equal(d.meta.adsDaily.rows.length, 28);
    assert.deepEqual(d.gbp.reviews.map(r => [r.review_id, r.stars, r.reviewer]), [['R1', 1, 'Dana'], ['R2', 5, 'Sam'], ['R3', 2, 'Anonymous']]);
    assert.deepEqual(d.gbp.metrics, [{ date: '2026-10-20', CALL_CLICKS: 4, WEBSITE_CLICKS: 9 }]);
  } finally { await cleanup(); }
});

test('one failing platform does not take down the other', async () => {
  const { call, cleanup } = await setup({}, { gbpDown: true });
  try {
    const d = (await call('GET', `${A}/board-data`, AGENT)).json();
    assert.match(d.gbp.error, /expired or revoked/);
    assert.equal(d.meta.account.name, 'Test Account');
    assert.equal((await call('GET', `${A}/gbp/reviews`, AGENT)).statusCode, 502);
  } finally { await cleanup(); }
});

test('signals cover stalled delivery, placeholder creative and unanswered bad reviews', async () => {
  const { call, cleanup } = await setup();
  try {
    const { signals, findings } = (await call('GET', `${A}/signals`, AGENT)).json();
    const ids = signals.map(s => s.id);
    assert.ok(ids.includes('meta-delivery-stalled'));
    const ph = signals.find(s => s.id === 'meta-placeholder-creative');
    assert.deepEqual(ph.suggested, [{ type: 'meta.pause', target: '222', label: 'Pause AS1_PLACEHOLDER_AddCreative' }]);
    assert.ok(ids.includes('gbp-review-R1'), '1-star without a reply');
    assert.ok(!ids.includes('gbp-review-R3'), 'already answered');
    assert.ok(findings.some(f => f.includes('positive review')), 'R2 has waited over a day');
    assert.ok(findings.some(f => f.includes('No monthly Meta cap')));
  } finally { await cleanup(); }
});

test('budget signal fires at the hold line of the configured cap', async () => {
  const { call, cleanup } = await setup({}, { cap: 40000 });
  try {
    const { signals } = (await call('GET', `${A}/signals`, AGENT)).json();
    const b = signals.find(s => s.kind === 'budget');
    assert.ok(b, 'spend 39,000 is 97.5% of 40,000');
    assert.deepEqual(b.suggested.map(s => s.target).sort(), ['C1', 'C2']);
  } finally { await cleanup(); }
});

test('off-brand text is refused at proposal time', async () => {
  const { call, cleanup } = await setup();
  try {
    const r = await call('POST', `${A}/actions`, AGENT, { type: 'gbp.reply_review', target: 'R1', params: { comment: 'SORRY!! This miracle fix ends tonight' }, reason: 'Reply to 1-star review' });
    assert.equal(r.statusCode, 422);
    assert.ok(r.json().voice.length >= 3);
    const missingReason = await call('POST', `${A}/actions`, AGENT, { type: 'meta.pause', target: '222' });
    assert.equal(missingReason.statusCode, 400);
    const badType = await call('POST', `${A}/actions`, AGENT, { type: 'meta.delete', target: '222', reason: 'x' });
    assert.equal(badType.statusCode, 400);
  } finally { await cleanup(); }
});

test('agents propose, only the owner approves, and dry run sends nothing', async () => {
  const { call, platforms, cleanup } = await setup();
  try {
    const p = await call('POST', `${A}/actions`, AGENT, { type: 'gbp.reply_review', target: 'R1', params: { comment: 'Thank you for telling us, Dana. Could you call us so we can make it right?' }, reason: '1-star review', signal_id: 'gbp-review-R1' });
    assert.equal(p.statusCode, 201);
    const a = p.json();
    assert.equal(a.status, 'pending');
    assert.equal(a.summary, "Reply to Dana's 1-star review");
    assert.equal((await call('POST', `${A}/actions/${a.id}/approve`, AGENT)).statusCode, 403);
    const done = (await call('POST', `${A}/actions/${a.id}/approve`, OWNER, { note: 'ok' })).json();
    assert.equal(done.status, 'dry_run');
    assert.deepEqual(done.history.map(h => h.event), ['proposed', 'approved', 'dry_run']);
    assert.equal(platforms.writes().length, 0, 'no write reached any platform');
    assert.equal((await call('POST', `${A}/actions/${a.id}/approve`, OWNER)).statusCode, 409, 'cannot run twice');
  } finally { await cleanup(); }
});

test('with dry run off, approved actions run exactly once against the platform', async () => {
  const { call, platforms, cleanup } = await setup({ DRY_RUN: 'false' });
  try {
    const pause = (await call('POST', `${A}/actions`, OWNER, { type: 'meta.pause', target: '222', reason: 'Placeholder creative' })).json();
    assert.equal(platforms.writes().length, 0, 'proposing sends nothing');
    const done = (await call('POST', `${A}/actions/${pause.id}/approve`, OWNER)).json();
    assert.equal(done.status, 'executed');
    const w = platforms.writes();
    assert.equal(w.length, 1);
    assert.equal(w[0].url.pathname, '/v23.0/222');
    assert.equal(new URLSearchParams(w[0].body).get('status'), 'PAUSED');

    const budget = (await call('POST', `${A}/actions`, AGENT, { type: 'meta.set_daily_budget', target: 'S1', params: { amount: 1500 }, reason: 'Scale prospecting' })).json();
    assert.equal(budget.checks[0].check, 'budget');
    assert.equal(pause.summary, 'Pause ad AS1_PLACEHOLDER_AddCreative (Retargeting)');
    assert.equal(budget.summary, 'Set the daily budget of ad set Prospecting to INR 1,500');
    await call('POST', `${A}/actions/${budget.id}/approve`, OWNER);
    assert.equal(new URLSearchParams(platforms.writes()[1].body).get('daily_budget'), '150000', 'INR in paise');

    const post = (await call('POST', `${A}/actions`, AGENT, { type: 'gbp.create_post', params: { summary: 'Two openings left this week if you have been meaning to come in.', url: 'https://example.com/book' }, reason: 'Thin calendar' })).json();
    await call('POST', `${A}/actions/${post.id}/approve`, OWNER);
    const gw = platforms.writes()[2];
    assert.equal(gw.url.pathname, '/v4/accounts/1/locations/2/localPosts');
    assert.equal(JSON.parse(gw.body).callToAction.url, 'https://example.com/book');
  } finally { await cleanup(); }
});

test('rejected actions never run, and the list filters by status', async () => {
  const { call, platforms, cleanup } = await setup({ DRY_RUN: 'false' });
  try {
    const a = (await call('POST', `${A}/actions`, AGENT, { type: 'meta.resume', target: '111', reason: 'Restart' })).json();
    assert.equal((await call('POST', `${A}/actions/${a.id}/reject`, OWNER, { note: 'not yet' })).json().status, 'rejected');
    assert.equal((await call('POST', `${A}/actions/${a.id}/approve`, OWNER)).statusCode, 409);
    assert.equal(platforms.writes().length, 0);
    assert.equal((await call('GET', `${A}/actions?status=rejected`, AGENT)).json().actions.length, 1);
    assert.equal((await call('GET', `${A}/actions?status=pending`, AGENT)).json().actions.length, 0);
  } finally { await cleanup(); }
});

test('unconfigured platforms answer 503 instead of guessing', async () => {
  const { call, cleanup } = await setup({ GOOGLE_REFRESH_TOKEN: '' });
  try {
    assert.equal((await call('GET', `${A}/gbp/reviews`, AGENT)).statusCode, 503);
    assert.equal((await call('POST', `${A}/actions`, AGENT, { type: 'gbp.create_post', params: { summary: 'Hello there.' }, reason: 'x' })).statusCode, 503);
    assert.equal((await call('GET', `${A}/board-data`, AGENT)).json().gbp, null);
  } finally { await cleanup(); }
});

test('two approvals arriving together run the action once', async () => {
  const { call, platforms, cleanup } = await setup({ DRY_RUN: 'false' });
  try {
    const a = (await call('POST', `${A}/actions`, OWNER, { type: 'meta.pause', target: '222', reason: 'Placeholder creative' })).json();
    const [r1, r2] = await Promise.all([call('POST', `${A}/actions/${a.id}/approve`, OWNER), call('POST', `${A}/actions/${a.id}/approve`, OWNER)]);
    assert.deepEqual([r1.statusCode, r2.statusCode].sort(), [200, 409]);
    assert.equal(platforms.writes().length, 1);
  } finally { await cleanup(); }
});

test('actions survive a restart (file store)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'smat-api-'));
  try {
    const s1 = await openStore(dir);
    await s1.insert('actions', { id: 'x1', status: 'pending' });
    await s1.update('actions', 'x1', { status: 'rejected' });
    const s2 = await openStore(dir);
    assert.equal((await s2.get('actions', 'x1')).status, 'rejected');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('whoami tells the page which key it holds', async () => {
  const { call, cleanup } = await setup();
  try {
    const owner = (await call('GET', '/v1/whoami', OWNER)).json();
    assert.deepEqual([owner.role, owner.client, owner.clients.map(c => c.slug)], ['owner', 'acme', ['acme']]);
    const agent = (await call('GET', '/v1/whoami', AGENT)).json();
    assert.deepEqual([agent.role, agent.client, agent.clients.map(c => c.slug)], ['agent', null, ['acme', 'beta']]);
    assert.equal((await call('GET', '/v1/whoami')).statusCode, 401);
  } finally { await cleanup(); }
});

test('approvals page is served with a strict policy and no secrets', async () => {
  const { call, cleanup } = await setup();
  try {
    const page = await call('GET', '/approve');
    assert.equal(page.statusCode, 200);
    assert.match(page.headers['content-type'], /text\/html/);
    assert.match(page.headers['content-security-policy'], /default-src 'none'; script-src 'self'/);
    assert.doesNotMatch(page.headers['content-security-policy'], /unsafe-inline/);
    assert.equal(page.headers['cache-control'], 'no-store');
    assert.doesNotMatch(page.body, /<script>(?!<\/script>)|style=/, 'no inline script or style for the policy to block');
    for (const asset of ['/approve.js', '/approve.css']) assert.equal((await call('GET', asset)).statusCode, 200);
    const js = (await call('GET', '/approve.js')).body;
    assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|document\.write/, 'API text is never parsed as HTML');
    assert.ok(!page.body.includes(OWNER) && !js.includes(OWNER) && !page.body.includes(AGENT));
  } finally { await cleanup(); }
});

test('each client gets its own rules: industry pack, never-list and competitors', async () => {
  const { call, cleanup } = await setup();
  try {
    const cure = await call('POST', `${A}/actions`, AGENT, { type: 'gbp.reply_review', target: 'R1', params: { comment: 'Thank you. Our juice fights diabetes, so do try it again.' }, reason: 'reply' });
    assert.equal(cure.statusCode, 422, 'food pack blocks health cure claims');
    assert.ok(cure.json().voice.some(v => /cure or prevention/i.test(v)));
    const rival = await call('POST', `${A}/actions`, AGENT, { type: 'gbp.reply_review', target: 'R1', params: { comment: 'Thank you, Dana. Unlike GlowBar we answer every call.' }, reason: 'reply' });
    assert.ok(rival.json().voice.some(v => /competitor/i.test(v)), 'naming a competitor fails');
    const promise = (await call('POST', `${A}/actions`, AGENT, { type: 'gbp.create_post', params: { summary: 'Our thali, now sugar-free. Order today.' }, reason: 'post' })).json();
    assert.match(promise.checks[0].message, /nutrition claim/, 'pack promises are named for the owner');
  } finally { await cleanup(); }
});

test('clients are isolated: data, actions and approvals', async () => {
  const { call, platforms, cleanup } = await setup({ DRY_RUN: 'false' });
  try {
    assert.equal((await call('GET', `${B}/board-data`, AGENT)).json().meta, null, 'beta has no Meta, even though acme does');
    assert.equal((await call('GET', `${B}/meta/summary`, AGENT)).statusCode, 503);
    const a = (await call('POST', `${A}/actions`, AGENT, { type: 'meta.pause', target: '222', reason: 'Placeholder creative' })).json();
    assert.equal(a.client, 'acme');
    assert.equal((await call('GET', `${B}/actions`, AGENT)).json().actions.length, 0, "beta's list doesn't show acme's actions");
    assert.equal((await call('GET', `${B}/actions/${a.id}`, AGENT)).statusCode, 404, "acme's action isn't reachable through beta");
    // Beta's owner can't see acme at all, nor approve its action by any route.
    assert.equal((await call('GET', `${A}/board-data`, OWNER_B)).statusCode, 404);
    assert.equal((await call('POST', `${A}/actions/${a.id}/approve`, OWNER_B)).statusCode, 404);
    assert.equal((await call('POST', `${B}/actions/${a.id}/approve`, OWNER_B)).statusCode, 404);
    assert.equal(platforms.writes().length, 0, 'nothing ran');
    assert.equal((await call('GET', '/v1/clients/nope/board-data', AGENT)).statusCode, 404);
    assert.deepEqual((await call('GET', '/v1/clients', OWNER_B)).json().clients.map(c => c.slug), ['beta']);
    // Acme's own owner can.
    assert.equal((await call('POST', `${A}/actions/${a.id}/approve`, OWNER)).json().status, 'executed');
    assert.equal(platforms.writes()[0].url.pathname, '/v23.0/222');
  } finally { await cleanup(); }
});
