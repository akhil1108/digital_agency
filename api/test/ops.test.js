// Operations: backups that restore, and failed sign-ins slowed down.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { openStore, restoreInto } from '../src/store.js';

const AGENT = 'agent-key-0123456789abcdefghij', OWNER = 'owner-key-acme-0123456789abcdef';

async function setup(dir) {
  dir ||= await mkdtemp(join(tmpdir(), 'smat-ops-'));
  let clock = new Date('2026-12-26T09:00:00Z');
  const cfg = loadConfig({ API_KEY: AGENT, OWNER_KEY__ACME: OWNER, DATA_DIR: dir }, { clients: { acme: { name: 'Acme', channels: ['instagram'], rules: {} } } });
  const app = await buildApp({ cfg, store: await openStore(dir), logger: false, now: () => clock, fetchImpl: async () => { throw new Error('no network'); } });
  const call = (method, url, key, payload, ip = '203.0.113.7') => app.inject({ method, url, payload, remoteAddress: ip, headers: key ? { authorization: `Bearer ${key}` } : {} });
  return { dir, call, tick: m => { clock = new Date(clock.getTime() + m * 60e3); }, close: () => app.close() };
}

test('a backup holds everything, and restores into a server that works the same', async () => {
  const s = await setup();
  const { key: editor } = (await s.call('POST', '/v1/staff', AGENT, { name: 'Ravi', role: 'editor' })).json();
  const post = (await s.call('POST', '/v1/clients/acme/posts', editor, { channel: 'instagram', text: 'Fresh thali today.', scheduled_for: '2026-12-28T13:00:00+05:30' })).json();
  await s.call('POST', '/v1/onboarding/invites', AGENT, { label: 'Spice Route' });

  assert.equal((await s.call('GET', '/v1/backup', editor)).statusCode, 403, 'admins only');
  assert.equal((await s.call('GET', '/v1/backup', OWNER)).statusCode, 403, 'never an owner');
  const b = (await s.call('GET', '/v1/backup', AGENT)).json();
  assert.equal(b.kind, 'smat-backup');
  assert.deepEqual(Object.keys(b.collections).sort(), ['audit', 'onboarding', 'posts', 'staff']);
  await s.close();

  const fresh = await mkdtemp(join(tmpdir(), 'smat-restore-'));
  await restoreInto(fresh, b.collections);
  await assert.rejects(restoreInto(fresh, b.collections), /already holds data/, 'never overwrites');
  await assert.rejects(restoreInto(await mkdtemp(join(tmpdir(), 'x-')), { '../evil': [] }), /bad collection/);
  const r = await setup(fresh);
  try {
    assert.equal((await r.call('GET', '/v1/whoami', editor)).json().staff.name, 'Ravi', 'staff keys work after a restore');
    assert.equal((await r.call('GET', `/v1/clients/acme/posts/${post.id}`, OWNER)).json().text, 'Fresh thali today.');
    assert.equal((await r.call('GET', '/v1/onboarding', AGENT)).json().onboarding.length, 1);
  } finally { await r.close(); await rm(s.dir, { recursive: true, force: true }); await rm(fresh, { recursive: true, force: true }); }
});

test('20 failed sign-ins from one address pause it for 15 minutes; others are not affected', async () => {
  const s = await setup();
  try {
    for (let i = 0; i < 20; i++) assert.equal((await s.call('GET', '/v1/whoami', `wrong-key-${i}-0123456789abcdefgh`)).statusCode, 401);
    assert.equal((await s.call('GET', '/v1/whoami', AGENT)).statusCode, 429, 'even a right key waits from that address');
    assert.equal((await s.call('GET', '/onboard/api', 'x'.repeat(43))).statusCode, 429, 'invite links too');
    assert.equal((await s.call('GET', '/v1/whoami', AGENT, undefined, '198.51.100.9')).statusCode, 200, 'another address is fine');
    assert.equal((await s.call('GET', '/health')).statusCode, 200, 'health is never limited');
    s.tick(16);
    assert.equal((await s.call('GET', '/v1/whoami', AGENT)).statusCode, 200, 'after 15 minutes');
  } finally { await s.close(); await rm(s.dir, { recursive: true, force: true }); }
});
