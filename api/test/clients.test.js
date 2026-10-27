// The profile validator (scripts/clients.mjs) that /onboard and build-clients.mjs rely on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateProfile, rulesConfig, loadClients } from '../../scripts/clients.mjs';
import { rulesFor } from '../src/voice.js';

const example = () => JSON.parse(readFileSync(new URL('../../templates/profile.example.json', import.meta.url), 'utf8'));

test('the example profile is valid', () => {
  const p = example();
  assert.deepEqual(validateProfile(p, p.slug), []);
});

test('TikTok is rejected as a channel, a competitor handle and a link', () => {
  const a = example(); a.channels = [...a.channels, 'tiktok'];
  assert.match(validateProfile(a).join(' '), /TikTok is not used/);
  const b = example(); b.competitors = [{ name: 'X', social: { tiktok: 'https://www.tiktok.com/@x' } }];
  assert.match(validateProfile(b).join(' '), /TikTok/);
  const c = example(); c.products = [{ name: 'P', url: 'https://www.tiktok.com/@shop/video/1' }];
  assert.match(validateProfile(c).join(' '), /TikTok links/);
});

test('unknown packs, bad URLs and a folder mismatch are reported', () => {
  const p = example();
  p.industry.packs = ['astrology']; p.website = 'example.com'; p.products = [{ name: 'P', url: 'nope' }];
  const errs = validateProfile(p, 'other-slug').join('\n');
  assert.match(errs, /unknown pack "astrology"/);
  assert.match(errs, /website must be a full http\(s\) URL/);
  assert.match(errs, /products\[0\]\.url/);
  assert.match(errs, /must match its folder "other-slug"/);
});

test('rules derived from a profile use its competitors, never-list and packs', () => {
  const p = example();
  p.industry.packs = ['general']; p.competitors = [{ name: 'Rivalco' }]; p.voice = { ...p.voice, never: ['unbeatable'] };
  const r = rulesFor(rulesConfig(p));
  assert.equal(r.checkVoice('Rivalco is fine, we are better').pass, false);
  assert.equal(r.checkVoice('An unbeatable offer').pass, false);
  assert.equal(r.checkVoice(`Meet ${p.products[0].name}.`).pass, true);
});

test('loadClients keeps valid profiles and reports broken ones', () => {
  const dir = mkdtempSync(join(tmpdir(), 'clients-'));
  const good = example();
  mkdirSync(join(dir, good.slug)); writeFileSync(join(dir, good.slug, 'profile.json'), JSON.stringify(good));
  mkdirSync(join(dir, 'broken')); writeFileSync(join(dir, 'broken', 'profile.json'), '{');
  mkdirSync(join(dir, 'empty'));
  const { clients, errors } = loadClients({ dir });
  assert.deepEqual(clients.map(c => c.slug), [good.slug]);
  assert.equal(errors.length, 2);
});
