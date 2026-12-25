#!/usr/bin/env node
// Checks a deployed integrations API end to end, in a few seconds, without touching any client:
//
//   API_URL=https://app.example.in API_KEY=<agency key> node scripts/smoke.mjs
//
// Health, the four pages and their security headers, the agency key, and an onboarding link round trip
// (created, opened, then revoked at once, labelled "smoke test"). Exits non-zero if anything fails.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

try {
  for (const line of readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
} catch {}
const { API_URL, API_KEY } = process.env;
if (!API_URL || !API_KEY) { console.error('Set API_URL and API_KEY (the agency key).'); process.exit(1); }

let failed = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ` (${extra})` : ''}`); if (!cond) failed++; return cond; };
const get = (path, key, opts = {}) => fetch(new URL(path, API_URL), { ...opts, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });

try {
  const h = await get('/health');
  const health = await h.json().catch(() => ({}));
  ok('health', h.ok && health.ok === true, `dry run ${health.dryRun ? 'on' : 'OFF'}, ${health.clients} clients`);
  if (new URL(API_URL).protocol !== 'https:' && !/^(localhost|127\.)/.test(new URL(API_URL).hostname)) ok('served over https', false, API_URL);
  for (const page of ['/admin', '/onboard', '/approve']) {
    const r = await get(page);
    ok(`page ${page}`, r.ok && /default-src 'none'/.test(r.headers.get('content-security-policy') || ''), `${r.status}`);
  }
  ok('unknown key refused', (await get('/v1/whoami', 'not-a-real-key-0123456789abcdef')).status === 401);
  const who = await (await get('/v1/whoami', API_KEY)).json();
  if (ok('agency key accepted', who.role === 'agent', who.staff?.name)) {
    const inv = await get('/v1/onboarding/invites', API_KEY, { method: 'POST', body: JSON.stringify({ label: 'smoke test', days: 1 }) });
    const link = await inv.json().catch(() => ({}));
    if (ok('onboarding link created', inv.status === 201 && link.url, link.url ? new URL(link.url).origin : `${inv.status}`)) {
      const form = await get('/onboard/api', link.url.split('#')[1]);
      ok('onboarding form opens with the link', form.ok);
      ok('link points at this server', new URL(link.url).origin === new URL(API_URL).origin, 'set PUBLIC_URL if not');
      ok('smoke test link revoked', (await get(`/v1/onboarding/${encodeURIComponent(link.id)}/revoke`, API_KEY, { method: 'POST' })).ok);
    }
  }
} catch (e) { ok('server reachable', false, e.cause?.code || e.message); }
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
