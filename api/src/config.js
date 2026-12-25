// Configuration: agency-wide settings and secrets from the environment (see .env.example), and the clients from
// clients.json, which scripts/build-clients.mjs generates from clients/*/profile.json (account ids, budget caps,
// voice rules; no secrets). Each client's owner key and any per-client platform tokens come from the environment:
//   OWNER_KEY__<SLUG>, META_ACCESS_TOKEN__<SLUG>, GOOGLE_REFRESH_TOKEN__<SLUG>
// where <SLUG> is the client's slug in capitals with dashes as underscores (acme-foods -> ACME_FOODS).
// Clients can also be activated at runtime from the agency console; those live in the store (see server.js),
// and their owner key is issued there.

import { readFileSync, existsSync } from 'node:fs';

export const envSlug = slug => slug.toUpperCase().replace(/-/g, '_');

export function loadConfig(env = process.env, { clients } = {}) {
  const list = v => (v || '').split(',').map(s => s.trim()).filter(Boolean);
  const file = env.CLIENTS_FILE || './clients.json';
  const source = clients ?? (env.CLIENTS_JSON ? JSON.parse(env.CLIENTS_JSON) : existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});

  const cfg = {
    port: +env.PORT || 8080,
    host: env.HOST || '0.0.0.0',
    // The agency's agent key: reads and proposes for every client. Owner keys are per client.
    apiKey: env.API_KEY || '',
    // Approved actions are recorded but not sent until this is explicitly "false".
    dryRun: env.DRY_RUN !== 'false',
    dataDir: env.DATA_DIR || './data',
    corsOrigins: list(env.CORS_ORIGINS),
    metaApiVersion: env.META_API_VERSION || 'v23.0',
    // The public address of this API, for onboarding links (https://api.example.com). Defaults to the request's host.
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    // Your own onboarding form definition; the default is forms/onboarding.json (see forms/README.md).
    onboardingForm: env.ONBOARDING_FORM || '',
    // Behind a proxy that sets X-Forwarded-For (Fly.io does), so failed sign-ins are counted per real client address.
    trustProxy: env.TRUST_PROXY === 'true',
    clients: {},
  };

  // Clients activated at runtime (from the agency console) are built the same way, so they pick up shared or
  // per-client platform tokens from this environment too. The closure keeps env out of the config object.
  cfg.makeClient = (slug, entry) => buildClient(slug, entry, env, cfg.metaApiVersion);
  for (const [slug, c] of Object.entries(source)) cfg.clients[slug] = cfg.makeClient(slug, c);
  return cfg;
}

// One client from its clients.json entry (see apiEntry in profile.js) plus its secrets from the environment.
function buildClient(slug, c, env, metaApiVersion) {
  const k = envSlug(slug);
  const meta = { accessToken: env[`META_ACCESS_TOKEN__${k}`] || env.META_ACCESS_TOKEN || '', adAccountId: String(c.meta?.adAccountId || '').replace(/^act_/, ''), apiVersion: metaApiVersion };
  const gbp = {
    clientId: env.GOOGLE_CLIENT_ID || '', clientSecret: env.GOOGLE_CLIENT_SECRET || '',
    refreshToken: env[`GOOGLE_REFRESH_TOKEN__${k}`] || env.GOOGLE_REFRESH_TOKEN || '',
    accountId: String(c.gbp?.accountId || '').replace(/^accounts\//, ''), locationId: String(c.gbp?.locationId || '').replace(/^locations\//, ''),
  };
  meta.enabled = Boolean(meta.accessToken && meta.adAccountId);
  gbp.enabled = Boolean(gbp.clientId && gbp.clientSecret && gbp.refreshToken && gbp.accountId && gbp.locationId);
  return {
    slug, name: c.name || slug, ownerKey: env[`OWNER_KEY__${k}`] || '', ownerKeyHash: '',
    rules: c.rules || {}, channels: c.channels || [], currency: c.currency || 'INR', metaMonthlyCap: +c.metaMonthlyCap || 0, holdPct: +c.holdPct || 90,
    meta, gbp,
  };
}

export function checkConfig(cfg) {
  const problems = [];
  if (cfg.apiKey.length < 24) problems.push('API_KEY must be set to a random string of at least 24 characters.');
  const seen = new Map([[cfg.apiKey, 'API_KEY']]);
  for (const c of Object.values(cfg.clients)) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(c.slug)) problems.push(`client "${c.slug}": invalid slug.`);
    if (!c.ownerKey && c.ownerKeyHash) continue; // an owner key issued from the agency console (only its hash is kept)
    if (c.ownerKey.length < 24) problems.push(`OWNER_KEY__${envSlug(c.slug)} must be set to a random string of at least 24 characters (owner of ${c.name}).`);
    else if (seen.has(c.ownerKey)) problems.push(`OWNER_KEY__${envSlug(c.slug)} must differ from ${seen.get(c.ownerKey)}.`);
    else seen.set(c.ownerKey, `OWNER_KEY__${envSlug(c.slug)}`);
  }
  return problems;
}
