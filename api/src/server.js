// Integrations API: one place for the board and the agents to read each client's Meta Ads and Google Business
// Profile, and to propose changes that run only after that client's owner approves them.

import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { loadConfig, checkConfig } from './config.js';
import { openStore } from './store.js';
import { createMetaAdapter } from './adapters/meta.js';
import { createGbpAdapter } from './adapters/gbp.js';
import { deriveSignals } from './signals.js';
import { createActions, ActionError, ACTION_TYPES } from './actions.js';
import { rulesFor } from './voice.js';
import { UpstreamError } from './http.js';

const CACHE_MS = 5 * 60 * 1000;
// The owner approvals page: three static files, served with a policy that allows nothing but this origin.
const PAGE = { '/approve': ['approve.html', 'text/html; charset=utf-8'], '/approve.js': ['approve.js', 'text/javascript; charset=utf-8'], '/approve.css': ['approve.css', 'text/css; charset=utf-8'] };
const PAGE_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
};
const iso = d => d.toISOString().slice(0, 10);

// Everything one client needs: its config, platform adapters, voice rules, cached board data and actions.
function clientContext(c, { cfg, store, fetchImpl, now }) {
  const ctx = {
    slug: c.slug, name: c.name, store,
    cfg: { ...c, dryRun: cfg.dryRun },
    meta: c.meta.enabled ? createMetaAdapter(c.meta, fetchImpl) : null,
    gbp: c.gbp.enabled ? createGbpAdapter(c.gbp, fetchImpl) : null,
    rules: rulesFor(c.rules),
  };
  // Board data in the same shape as board/data/live.js, cached so the board and agents don't hammer
  // platform rate limits. A failing platform is reported in place instead of failing the whole response.
  let cached = null;
  ctx.invalidate = () => { cached = null; };
  ctx.boardData = async ({ fresh = false } = {}) => {
    if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.data;
    const today = now(), monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    const ago = n => { const d = new Date(today); d.setUTCDate(d.getUTCDate() - n); return d; };
    const mtd = { from: iso(monthStart), to: iso(today) }, last14 = { from: iso(ago(13)), to: iso(today) };
    const guard = async (platform, fn) => {
      if (!ctx[platform]) return null;
      try { return await fn(); } catch (e) { return { error: e instanceof UpstreamError ? e.message : `${platform} request failed` }; }
    };
    const [meta, gbp] = await Promise.all([
      guard('meta', async () => {
        const [account, campaigns, ads] = await Promise.all([ctx.meta.account(), ctx.meta.campaignsMonthToDate(mtd), ctx.meta.adsDaily(last14)]);
        return { account: { id: account.id, name: account.name }, currency: account.currency, monthToDate: { ...mtd, campaigns }, adsDaily: { ...last14, rows: ads } };
      }),
      guard('gbp', async () => {
        const [reviews, metrics] = await Promise.all([ctx.gbp.reviews(), ctx.gbp.dailyMetrics({ from: iso(ago(28)), to: iso(ago(1)) })]);
        return { reviews, metrics };
      }),
    ]);
    const data = { client: c.slug, name: c.name, fetchedAt: today.toISOString(), source: 'Integrations API', meta, gbp };
    cached = { at: Date.now(), data };
    return data;
  };
  ctx.actions = createActions(ctx);
  return ctx;
}

export async function buildApp({ cfg = loadConfig(), fetchImpl = fetch, store, logger = true, now = () => new Date() } = {}) {
  const problems = checkConfig(cfg);
  if (problems.length) throw new Error(problems.join(' '));
  store ||= await openStore(cfg.dataDir);
  const clients = Object.fromEntries(Object.values(cfg.clients).map(c => [c.slug, clientContext(c, { cfg, store, fetchImpl, now })]));

  const app = Fastify({ logger: logger && { redact: ['req.headers.authorization'] }, bodyLimit: 64 * 1024 });
  await app.register(cors, { origin: cfg.corsOrigins.length ? cfg.corsOrigins : false, allowedHeaders: ['Authorization', 'Content-Type'], methods: ['GET', 'POST'] });

  // Auth: Bearer <API_KEY> is the agency's agent role (read + propose, every client).
  // Bearer <OWNER_KEY__SLUG> is that client's owner (read, propose, approve and reject, that client only).
  const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/v1/')) return;
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const owner = token && Object.values(cfg.clients).find(c => same(token, c.ownerKey));
    if (owner) { req.role = 'owner'; req.client = owner.slug; }
    else if (token && same(token, cfg.apiKey)) req.role = 'agent';
    else return reply.code(401).send({ error: 'missing or invalid API key' });
  });
  const visible = req => Object.values(clients).filter(c => req.role === 'agent' || c.slug === req.client);
  // Resolve :client; an owner can only reach their own. Unknown and forbidden look the same, so slugs don't leak.
  const client = async (req, reply) => {
    const c = clients[req.params.client];
    if (!c || (req.role === 'owner' && req.client !== c.slug)) return reply.code(404).send({ error: 'no such client' });
    req.ctx = c;
  };
  const ownerOnly = async (req, reply) => { if (req.role !== 'owner') return reply.code(403).send({ error: "only the client's owner key can approve or reject" }); };
  const need = platform => async (req, reply) => { if (!req.ctx[platform]) return reply.code(503).send({ error: `${platform} is not configured for ${req.ctx.name}` }); };

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ActionError) return reply.code(err.status).send({ error: err.message, ...err.extra });
    if (err instanceof UpstreamError) return reply.code(502).send({ error: err.message });
    if (err.validation) return reply.code(400).send({ error: err.message });
    req.log.error(err);
    return reply.code(500).send({ error: 'internal error' });
  });

  const pages = Object.fromEntries(await Promise.all(Object.entries(PAGE).map(async ([path, [file, type]]) =>
    [path, { type, body: await readFile(new URL(`../public/${file}`, import.meta.url)) }])));
  for (const [path, page] of Object.entries(pages)) app.get(path, async (req, reply) => reply.headers(PAGE_HEADERS).type(page.type).send(page.body));
  app.get('/favicon.ico', async (req, reply) => reply.code(204).send());

  // Public health check: no client names, just whether the service is up.
  app.get('/health', async () => ({ ok: true, dryRun: cfg.dryRun, clients: Object.keys(clients).length }));

  const summary = c => ({ slug: c.slug, name: c.name, platforms: { meta: Boolean(c.meta), gbp: Boolean(c.gbp) } });
  app.get('/v1/whoami', async req => ({ role: req.role, client: req.client || null, clients: visible(req).map(summary) }));
  app.get('/v1/clients', async req => ({ clients: visible(req).map(summary) }));

  const C = '/v1/clients/:client';
  app.get(`${C}/board-data`, { preHandler: client }, async req => req.ctx.boardData({ fresh: req.query.fresh === 'true' }));
  app.get(`${C}/signals`, { preHandler: client }, async req => {
    const data = await req.ctx.boardData({ fresh: req.query.fresh === 'true' });
    return { client: req.ctx.slug, fetchedAt: data.fetchedAt, ...deriveSignals(data, { metaMonthlyCap: req.ctx.cfg.metaMonthlyCap, holdPct: req.ctx.cfg.holdPct, now: now() }) };
  });
  const part = (platform, pick) => async req => {
    const d = await req.ctx.boardData();
    if (d[platform]?.error) throw new UpstreamError(platform, 502, d[platform].error);
    return pick(d[platform]);
  };
  app.get(`${C}/meta/summary`, { preHandler: [client, need('meta')] }, part('meta', m => ({ account: m.account, currency: m.currency, monthToDate: m.monthToDate })));
  app.get(`${C}/meta/ads/daily`, { preHandler: [client, need('meta')] }, part('meta', m => m.adsDaily));
  app.get(`${C}/gbp/reviews`, { preHandler: [client, need('gbp')] }, part('gbp', g => ({ reviews: g.reviews })));
  app.get(`${C}/gbp/metrics`, { preHandler: [client, need('gbp')] }, part('gbp', g => ({ metrics: g.metrics })));

  app.get(`${C}/actions/types`, { preHandler: client }, async req => Object.fromEntries(Object.entries(ACTION_TYPES).map(([k, v]) => [k, { platform: v.platform, available: Boolean(req.ctx[v.platform]) }])));
  app.get(`${C}/actions`, { preHandler: client }, async req => {
    const rows = (await store.list('actions')).filter(a => a.client === req.ctx.slug);
    const status = req.query.status;
    return { actions: (status ? rows.filter(a => a.status === status) : rows).sort((a, b) => b.created_at.localeCompare(a.created_at)) };
  });
  // An action is only reachable through the client it belongs to.
  const action = async (req, reply) => {
    const a = await store.get('actions', req.params.id);
    if (!a || a.client !== req.ctx.slug) return reply.code(404).send({ error: 'no such action' });
  };
  app.get(`${C}/actions/:id`, { preHandler: [client, action] }, async req => store.get('actions', req.params.id));
  app.post(`${C}/actions`, {
    preHandler: client,
    schema: { body: { type: 'object', required: ['type', 'reason'], additionalProperties: false, properties: {
      type: { type: 'string' }, target: { type: 'string' }, params: { type: 'object' }, reason: { type: 'string', maxLength: 1000 }, signal_id: { type: 'string', maxLength: 200 },
    } } },
  }, async (req, reply) => reply.code(201).send(await req.ctx.actions.propose(req.body, req.role)));
  const noteBody = { schema: { body: { type: ['object', 'null'], additionalProperties: false, properties: { note: { type: 'string', maxLength: 1000 } } } } };
  app.post(`${C}/actions/:id/approve`, { preHandler: [client, ownerOnly, action], ...noteBody }, async req => req.ctx.actions.approve(req.params.id, req.body?.note));
  app.post(`${C}/actions/:id/reject`, { preHandler: [client, ownerOnly, action], ...noteBody }, async req => req.ctx.actions.reject(req.params.id, req.body?.note));

  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cfg = loadConfig();
  const app = await buildApp({ cfg }).catch(e => { console.error(e.message); process.exit(1); });
  await app.listen({ port: cfg.port, host: cfg.host });
  const list = Object.values(cfg.clients).map(c => `${c.slug} (meta: ${c.meta.enabled}, gbp: ${c.gbp.enabled})`);
  app.log.info(`dry run: ${cfg.dryRun}; clients: ${list.length ? list.join(', ') : 'none (run scripts/build-clients.mjs)'}`);
}
