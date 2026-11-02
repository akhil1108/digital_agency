// Agency staff: a key per person, roles, and an audit log of who did what.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { openStore } from '../src/store.js';

const AGENT = 'agent-key-0123456789abcdefghij', OWNER = 'owner-key-acme-0123456789abcdef';
const A = '/v1/clients/acme';

async function setup(dir) {
  dir ||= await mkdtemp(join(tmpdir(), 'smat-staff-'));
  const cfg = loadConfig({ API_KEY: AGENT, OWNER_KEY__ACME: OWNER, DATA_DIR: dir }, { clients: { acme: { name: 'Acme Foods', channels: ['instagram'], rules: {} } } });
  let clock = new Date('2026-11-03T09:00:00Z');
  const app = await buildApp({ cfg, store: await openStore(dir), logger: false, now: () => clock, fetchImpl: async () => { throw new Error('no network'); } });
  const call = (method, url, key, payload) => app.inject({ method, url, payload, headers: key ? { authorization: `Bearer ${key}` } : {} });
  return { dir, call, tick: h => { clock = new Date(clock.getTime() + h * 3600e3); }, close: () => app.close(), cleanup: async () => { await app.close(); await rm(dir, { recursive: true, force: true }); } };
}
const add = async (call, key, body) => { const r = await call('POST', '/v1/staff', key, body); assert.equal(r.statusCode, 201, r.body); return r.json(); };

test('the agency key adds the first admin; each person signs in with their own key', async () => {
  const s = await setup();
  try {
    const { staff: asha, key } = await add(s.call, AGENT, { name: 'Asha', email: 'asha@agency.example.in', role: 'admin' });
    assert.match(key, /^stf_[\w-]{43}$/);
    assert.equal(asha.key_hash, undefined, 'the hash is never sent');
    const who = (await s.call('GET', '/v1/whoami', key)).json();
    assert.deepEqual([who.role, who.staff.name, who.staff.role], ['agent', 'Asha', 'admin']);
    assert.equal((await s.call('GET', '/v1/whoami', AGENT)).json().staff.name, 'Agency key');
    assert.equal((await s.call('GET', '/v1/staff', OWNER)).statusCode, 403, 'owners never manage staff');
    assert.ok(!(await readFile(join(s.dir, 'staff.json'), 'utf8')).includes(key), 'only the hash is stored');
    assert.equal((await s.call('POST', '/v1/staff', key, { name: 'X', role: 'owner' })).statusCode, 400, 'two roles only');
  } finally { await s.cleanup(); }
});

test('editors do the day-to-day; only admins handle keys, activation, revocation and staff', async () => {
  const s = await setup();
  try {
    const { key: admin } = await add(s.call, AGENT, { name: 'Asha', role: 'admin' });
    const { staff: ravi, key: editor } = await add(s.call, admin, { name: 'Ravi', role: 'editor' });
    const post = await s.call('POST', `${A}/posts`, editor, { channel: 'instagram', text: 'Fresh thali today.', scheduled_for: '2026-11-05T13:00:00+05:30' });
    assert.equal(post.statusCode, 201, 'editors use the calendar');
    assert.equal(post.json().history[0].by, 'Ravi', 'the post says who added it');
    const inv = await s.call('POST', '/v1/onboarding/invites', editor, { label: 'New shop' });
    assert.equal(inv.statusCode, 201, 'editors send onboarding links');
    const forbidden = [
      ['POST', `/v1/onboarding/${inv.json().id}/revoke`], ['POST', `/v1/onboarding/${inv.json().id}/activate`],
      ['POST', `${A}/owner-key`], ['GET', '/v1/staff'], ['POST', '/v1/staff'], ['GET', '/v1/audit'], ['POST', `/v1/staff/${ravi.id}`],
    ];
    for (const [m, u] of forbidden) assert.equal((await s.call(m, u, editor, m === 'POST' ? { name: 'x', role: 'admin' } : undefined)).statusCode, 403, `${m} ${u}`);
    assert.equal((await s.call('POST', `/v1/onboarding/${inv.json().id}/revoke`, admin)).statusCode, 200, 'admins can');
  } finally { await s.cleanup(); }
});

test('removing someone stops their key at once; admins cannot lock themselves out', async () => {
  const s = await setup();
  try {
    const { staff: asha, key: admin } = await add(s.call, AGENT, { name: 'Asha', role: 'admin' });
    const { staff: ravi, key: editor } = await add(s.call, admin, { name: 'Ravi', role: 'editor' });
    assert.equal((await s.call('POST', `/v1/staff/${asha.id}/remove`, admin)).statusCode, 409);
    assert.equal((await s.call('POST', `/v1/staff/${asha.id}`, admin, { role: 'editor' })).statusCode, 409);
    const promoted = (await s.call('POST', `/v1/staff/${ravi.id}`, admin, { role: 'admin' })).json();
    assert.equal(promoted.role, 'admin');
    assert.equal((await s.call('GET', '/v1/staff', editor)).statusCode, 200, 'a role change applies straight away');
    const fresh = (await s.call('POST', `/v1/staff/${ravi.id}/key`, admin)).json().key;
    assert.equal((await s.call('GET', '/v1/whoami', editor)).statusCode, 401, 'the old key stops');
    assert.equal((await s.call('GET', '/v1/whoami', fresh)).json().staff.name, 'Ravi');
    await s.call('POST', `/v1/staff/${ravi.id}/remove`, admin);
    assert.equal((await s.call('GET', '/v1/whoami', fresh)).statusCode, 401, 'removed');
    assert.equal((await s.call('POST', `/v1/staff/${ravi.id}/key`, admin)).statusCode, 409, 'no new key for a removed person');
  } finally { await s.cleanup(); }
});

test('the audit log says who did what, and keys survive a restart', async () => {
  const s = await setup();
  const { key: admin } = await add(s.call, AGENT, { name: 'Asha', role: 'admin' });
  const { key: editor } = await add(s.call, admin, { name: 'Ravi', role: 'editor' });
  const p = (await s.call('POST', `${A}/posts`, editor, { channel: 'instagram', text: 'Fresh thali today.', scheduled_for: '2026-11-05T13:00:00+05:30' })).json();
  await s.call('POST', `${A}/posts/${p.id}/approve`, OWNER, { note: 'ok' });
  await s.call('POST', '/v1/onboarding/invites', admin, { label: 'Spice Route' });
  await s.close();
  const again = await setup(s.dir);
  try {
    assert.equal((await again.call('GET', '/v1/whoami', editor)).json().staff.name, 'Ravi', 'restart');
    const log = (await again.call('GET', '/v1/audit', admin)).json().audit;
    const lines = log.map(r => `${r.actor.name}: ${r.action}`);
    assert.ok(lines.includes('Agency key: added Asha as admin'));
    assert.ok(lines.includes('Asha: added Ravi as editor'));
    assert.ok(lines.includes('Ravi: added a post on instagram (sent to the owner)'));
    assert.ok(lines.includes('Acme Foods (owner): post: approved by the owner'));
    assert.ok(lines.includes('Asha: created an onboarding link'));
    assert.deepEqual((await again.call('GET', '/v1/audit?client=acme', admin)).json().audit.map(r => r.actor.name), ['Acme Foods (owner)', 'Ravi']);
    const post = (await again.call('GET', `${A}/posts/${p.id}`, AGENT)).json();
    assert.deepEqual(post.history.map(h => h.by), ['Ravi', 'Acme Foods (owner)']);
  } finally { await again.cleanup(); }
});
