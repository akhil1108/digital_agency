// The onboarding form: its definition, how answers become a profile, and the invite-link flow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { openStore } from '../src/store.js';
import { PACKS } from '../src/voice.js';
import { loadForm, checkForm, submissionToProfile, slugify, DEFAULT_FORM } from '../src/form.js';
import { validateProfile } from '../src/profile.js';

const AGENT = 'agent-key-0123456789abcdefghij', OWNER = 'owner-key-acme-0123456789abcdef';
const packIds = Object.keys(PACKS);
const form = loadForm({ packs: PACKS });
const GOOD = {
  name: 'Chai & Co', description: 'Small-batch Assam tea, shipped across India.', website: 'https://chai.example.in',
  regions: 'Pune, Mumbai', languages: ['English', 'Hindi'], packs: ['food-beverage', 'retail-ecommerce'],
  products: [{ name: 'Masala Chai', category: 'Tea', url: 'https://chai.example.in/masala' }, {}],
  competitors: [{ name: 'LeafHouse', instagram: 'https://www.instagram.com/leafhouse' }],
  audiences: [{ name: 'Office tea lovers' }], channels: ['instagram', 'whatsapp', 'meta-ads'],
  words: ['warm', 'plain'], never: 'miracle, best ever', metaCap: '25,000', metaAdAccount: 'act_123',
  contactName: 'Asha', contactEmail: 'asha@chai.example.in', confirm: true, favouriteColour: 'ignored, not a field',
};

test('the default form is valid and asks for everything a profile needs', () => {
  assert.deepEqual(checkForm(JSON.parse(JSON.stringify(form))), []);
  const packs = form.sections.flatMap(s => s.fields).find(f => f.id === 'packs');
  assert.deepEqual(packs.options.map(o => o.value).sort(), packIds.sort(), 'pack options come from api/packs');
  const channels = form.sections.flatMap(s => s.fields).find(f => f.id === 'channels').options.map(o => o.value);
  assert.ok(channels.includes('whatsapp') && !channels.some(c => /tiktok/i.test(c)), 'no TikTok');
});

test('a customised definition is checked with the problem named', () => {
  const def = { sections: [{ id: 's', fields: [
    { id: 'name', label: 'Name', type: 'text', path: 'name' },
    { id: 'name', label: 'Again', type: 'text' },
    { id: 'x', label: 'X', type: 'colour' },
    { id: 'pick', label: 'Pick', type: 'select' },
    { id: 'l', label: 'L', type: 'list', fields: [{ id: 'm', label: 'M', type: 'list', fields: [] }] },
  ] }] };
  const p = checkForm(def).join('\n');
  assert.match(p, /name: duplicate id/);
  assert.match(p, /unknown type "colour"/);
  assert.match(p, /pick: needs "options"/);
  assert.match(p, /can't contain another list/);
  assert.match(p, /no field writes "channels"/);
});

test('answers become a valid draft profile', () => {
  const { errors, profile } = submissionToProfile(form, GOOD, { packIds, now: new Date('2026-10-28T10:00:00Z') });
  assert.deepEqual(errors, {});
  assert.deepEqual(validateProfile(profile, { packIds }), []);
  assert.equal(profile.slug, 'chai-and-co');
  assert.equal(profile.status, 'draft');
  assert.deepEqual(profile.market.regions, ['Pune', 'Mumbai'], 'comma text becomes a list');
  assert.equal(profile.market.country, 'IN');
  assert.deepEqual(profile.products, [{ name: 'Masala Chai', category: 'Tea', url: 'https://chai.example.in/masala' }], 'blank rows are dropped');
  assert.deepEqual(profile.competitors[0].social, { instagram: 'https://www.instagram.com/leafhouse' }, 'nested paths');
  assert.equal(profile.budget.meta.monthlyCap, 25000, '"25,000" is a number');
  assert.equal(profile.budget.google.monthlyCap, null, 'blank cap stays null: every spend change waits');
  assert.deepEqual(profile.voice.never, ['miracle', 'best ever']);
  assert.equal(profile.contact.email, 'asha@chai.example.in');
  assert.equal(profile.favouriteColour, undefined, 'answers that are not fields are dropped');
  assert.equal(profile.onboarding.via, 'form');
});

test('bad answers are reported per field, TikTok included', () => {
  const { errors } = submissionToProfile(form, {
    ...GOOD, name: '', website: 'chai.example', contactEmail: 'nope', confirm: false, metaAdAccount: 'my-account',
    channels: ['instagram', 'tiktok'], products: [{ name: 'Tea', url: 'https://www.tiktok.com/@chai' }], packs: ['astrology'],
  }, { packIds });
  assert.equal(errors.name, 'Required');
  assert.match(errors.website, /full link/);
  assert.match(errors.contactEmail, /email/);
  assert.match(errors.confirm, /tick/);
  assert.match(errors.metaAdAccount, /Numbers only/);
  assert.match(errors.channels, /TikTok/);
  assert.match(errors['products.0.url'], /TikTok/);
  assert.match(errors.packs, /Pick from the options/);
  assert.match(submissionToProfile(form, { ...GOOD, products: [] }, { packIds }).errors.products, /at least 1/);
});

test('fields without a path are kept under extra, so teams can add questions freely', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'form-'));
  try {
    const def = JSON.parse(await (await import('node:fs/promises')).readFile(DEFAULT_FORM, 'utf8'));
    def.brand.name = 'Acme Agency';
    def.sections.push({ id: 'more', title: 'More', fields: [{ id: 'gstin', label: 'GSTIN', type: 'text', pattern: '^[0-9A-Z]{15}$' }] });
    const file = join(dir, 'form.json');
    await writeFile(file, JSON.stringify(def));
    const custom = loadForm({ file, packs: PACKS });
    assert.equal(custom.brand.name, 'Acme Agency');
    const { errors, profile } = submissionToProfile(custom, { ...GOOD, gstin: '27ABCDE1234F1Z5' }, { packIds });
    assert.deepEqual(errors, {});
    assert.equal(profile.extra.gstin, '27ABCDE1234F1Z5');
    await writeFile(file, JSON.stringify({ sections: [] }));
    assert.throws(() => loadForm({ file, packs: PACKS }), /non-empty "sections"/, 'a broken form stops the server at startup');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('slugs are safe folder names', () => {
  assert.equal(slugify('Café Délice & Bakes!'), 'cafe-delice-and-bakes');
  assert.equal(slugify('   '), 'client');
});

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'smat-onb-'));
  let clock = new Date('2026-10-28T09:00:00Z');
  const cfg = loadConfig({ API_KEY: AGENT, OWNER_KEY__ACME: OWNER, DATA_DIR: dir, PUBLIC_URL: 'https://api.example.in/' }, { clients: { acme: { name: 'Acme', rules: {} } } });
  const app = await buildApp({ cfg, store: await openStore(dir), logger: false, now: () => clock, fetchImpl: async () => { throw new Error('no network'); } });
  const call = (method, url, key, payload) => app.inject({ method, url, payload, headers: key ? { authorization: `Bearer ${key}` } : {} });
  return { call, tick: days => { clock = new Date(clock.getTime() + days * 864e5); }, cleanup: async () => { await app.close(); await rm(dir, { recursive: true, force: true }); } };
}

test('invite link → save → fix → send → import, and the token is the only way in', async () => {
  const { call, cleanup } = await setup();
  try {
    assert.equal((await call('POST', '/v1/onboarding/invites', OWNER, {})).statusCode, 403, 'an owner key cannot create invites');
    const inv = await call('POST', '/v1/onboarding/invites', AGENT, { label: 'Chai & Co' });
    assert.equal(inv.statusCode, 201);
    const { id, url } = inv.json();
    assert.match(url, /^https:\/\/api\.example\.in\/onboard#[\w-]{40,}$/, 'PUBLIC_URL, token in the fragment');
    const token = url.split('#')[1];
    assert.equal(inv.json().token_hash, undefined);

    assert.equal((await call('GET', '/onboard/api')).statusCode, 401);
    assert.equal((await call('GET', '/onboard/api', 'x'.repeat(43))).statusCode, 401);
    assert.equal((await call('GET', '/onboard/api', AGENT)).statusCode, 401, 'API keys are not invite tokens');
    const start = (await call('GET', '/onboard/api', token)).json();
    assert.equal(start.status, 'open');
    assert.ok(start.form.sections.length > 5);

    const saved = await call('POST', '/onboard/api', token, { answers: { name: 'Chai & Co' } });
    assert.equal(saved.statusCode, 200, 'a partial draft saves without validation');
    assert.equal((await call('GET', '/onboard/api', token)).json().answers.name, 'Chai & Co', 'and comes back');

    const bad = await call('POST', '/onboard/api', token, { answers: { ...GOOD, website: 'nope' }, submit: true });
    assert.equal(bad.statusCode, 422);
    assert.ok(bad.json().errors.website);

    const sent = await call('POST', '/onboard/api', token, { answers: GOOD, submit: true });
    assert.equal(sent.statusCode, 200);
    assert.equal(sent.json().status, 'submitted');

    const list = (await call('GET', '/v1/onboarding', AGENT)).json().onboarding;
    assert.deepEqual(list.map(r => [r.id, r.status, r.name]), [[id, 'submitted', 'Chai & Co']]);
    assert.equal(list[0].answers, undefined, 'the list is a summary');
    assert.equal((await call('GET', '/v1/onboarding', OWNER)).statusCode, 403, 'owners cannot read other businesses\' onboarding');
    const one = (await call('GET', `/v1/onboarding/${id}`, AGENT)).json();
    assert.equal(one.profile.slug, 'chai-and-co');
    assert.equal(one.token_hash, undefined);

    assert.equal((await call('POST', `/v1/onboarding/${id}/imported`, AGENT)).json().status, 'imported');
    assert.equal((await call('POST', '/onboard/api', token, { answers: GOOD })).statusCode, 409, 'read-only after import');
    assert.equal((await call('GET', '/onboard/api', token)).json().status, 'imported', 'but still viewable');
  } finally { await cleanup(); }
});

test('invites expire and can be revoked', async () => {
  const { call, tick, cleanup } = await setup();
  try {
    const a = (await call('POST', '/v1/onboarding/invites', AGENT, { days: 2 })).json();
    const b = (await call('POST', '/v1/onboarding/invites', AGENT)).json();
    await call('POST', `/v1/onboarding/${b.id}/revoke`, AGENT);
    assert.equal((await call('GET', '/onboard/api', b.url.split('#')[1])).statusCode, 401, 'revoked');
    tick(3);
    assert.equal((await call('GET', '/onboard/api', a.url.split('#')[1])).statusCode, 410, 'expired');
    assert.equal((await call('POST', '/v1/onboarding/invites', AGENT, { days: 90 })).statusCode, 400, 'at most 60 days');
  } finally { await cleanup(); }
});

test('the form page is served with the strict policy', async () => {
  const { call, cleanup } = await setup();
  try {
    for (const p of ['/onboard', '/onboard.js', '/onboard.css']) {
      const r = await call('GET', p);
      assert.equal(r.statusCode, 200, p);
      assert.match(r.headers['content-security-policy'], /default-src 'none'/);
    }
    assert.doesNotMatch((await call('GET', '/onboard.js')).body, /innerHTML/, 'answers are never parsed as HTML');
  } finally { await cleanup(); }
});

test('the agency console is served with the strict policy, and the form preview is agent-only', async () => {
  const { call, cleanup } = await setup();
  try {
    for (const p of ['/admin', '/admin.js', '/admin.css']) {
      const r = await call('GET', p);
      assert.equal(r.statusCode, 200, p);
      assert.match(r.headers['content-security-policy'], /default-src 'none'/);
    }
    assert.doesNotMatch((await call('GET', '/admin.js')).body, /innerHTML/, 'names and answers are never parsed as HTML');
    const f = await call('GET', '/v1/onboarding/form', AGENT);
    assert.equal(f.statusCode, 200);
    assert.equal(f.json().file, 'onboarding.json');
    assert.ok(f.json().form.sections.length > 5);
    assert.equal((await call('GET', '/v1/onboarding/form', OWNER)).statusCode, 403);
    assert.equal((await call('GET', '/v1/onboarding/form')).statusCode, 401);
  } finally { await cleanup(); }
});
