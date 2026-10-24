// Integrations API: one place for the board and the agents to read Meta Ads and Google Business Profile,
// and to propose changes that run only after the owner approves them.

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
import { UpstreamError } from './http.js';

const CACHE_MS = 5 * 60 * 1000;
// The owner approvals page: three static files, served with a policy that allows nothing but this origin.
const PAGE = { '/approve': ['approve.html', 'text/html; charset=utf-8'], '/approve.js': ['approve.js', 'text/javascript; charset=utf-8'], '/approve.css': ['approve.css', 'text/css; charset=utf-8'] };
const PAGE_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
};
const iso = d => d.toISOString().slice(0, 10);

export async function buildApp({ cfg = loadConfig(), fetchImpl = fetch, store, logger = true, now = () => new Date() } = {}) {
  const problems = checkConfig(cfg);
  if (problems.length) throw new Error(problems.join(' '));
  store ||= await openStore(cfg.dataDir);

  const ctx = {
    cfg, store,
    meta: cfg.meta.enabled ? createMetaAdapter(cfg.meta, fetchImpl) : null,
    gbp: cfg.gbp.enabled ? createGbpAdapter(cfg.gbp, fetchImpl) : null,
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
    const data = { fetchedAt: today.toISOString(), source: 'Integrations API', meta, gbp };
    cached = { at: Date.now(), data };
    return data;
  };
  const actions = createActions(ctx);

  const app = Fastify({ logger: logger && { redact: ['req.headers.authorization'] }, bodyLimit: 64 * 1024 });
  await app.register(cors, { origin: cfg.corsOrigins.length ? cfg.corsOrigins : false, allowedHeaders: ['Authorization', 'Content-Type'], methods: ['GET', 'POST'] });

  // Auth: Bearer <API_KEY> is the agent role (read + propose); Bearer <OWNER_KEY> is the owner (also approve/reject).
  const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/v1/')) return;
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (token && same(token, cfg.ownerKey)) req.role = 'owner';
    else if (token && same(token, cfg.apiKey)) req.role = 'agent';
    else return reply.code(401).send({ error: 'missing or invalid API key' });
  });
  const ownerOnly = async (req, reply) => { if (req.role !== 'owner') return reply.code(403).send({ error: 'only the owner key can approve or reject' }); };
  const need = platform => async (req, reply) => { if (!ctx[platform]) return reply.code(503).send({ error: `${platform} is not configured` }); };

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

  app.get('/health', async () => ({ ok: true, dryRun: cfg.dryRun, platforms: { meta: Boolean(ctx.meta), gbp: Boolean(ctx.gbp) } }));

  app.get('/v1/whoami', async req => ({ role: req.role }));
  app.get('/v1/board-data', async req => ctx.boardData({ fresh: req.query.fresh === 'true' }));
  app.get('/v1/signals', async req => {
    const data = await ctx.boardData({ fresh: req.query.fresh === 'true' });
    return { fetchedAt: data.fetchedAt, ...deriveSignals(data, { metaMonthlyCap: cfg.metaMonthlyCap, holdPct: cfg.holdPct, now: now() }) };
  });

  app.get('/v1/meta/summary', { preHandler: need('meta') }, async () => {
    const d = await ctx.boardData();
    if (d.meta?.error) throw new UpstreamError('meta', 502, d.meta.error);
    return { account: d.meta.account, currency: d.meta.currency, monthToDate: d.meta.monthToDate };
  });
  app.get('/v1/meta/ads/daily', { preHandler: need('meta') }, async () => {
    const d = await ctx.boardData();
    if (d.meta?.error) throw new UpstreamError('meta', 502, d.meta.error);
    return d.meta.adsDaily;
  });
  app.get('/v1/gbp/reviews', { preHandler: need('gbp') }, async () => {
    const d = await ctx.boardData();
    if (d.gbp?.error) throw new UpstreamError('gbp', 502, d.gbp.error);
    return { reviews: d.gbp.reviews };
  });
  app.get('/v1/gbp/metrics', { preHandler: need('gbp') }, async () => {
    const d = await ctx.boardData();
    if (d.gbp?.error) throw new UpstreamError('gbp', 502, d.gbp.error);
    return { metrics: d.gbp.metrics };
  });

  app.get('/v1/actions/types', async () => Object.fromEntries(Object.entries(ACTION_TYPES).map(([k, v]) => [k, { platform: v.platform, available: Boolean(ctx[v.platform]) }])));
  app.get('/v1/actions', async req => {
    const rows = await store.list('actions');
    const status = req.query.status;
    return { actions: (status ? rows.filter(a => a.status === status) : rows).sort((a, b) => b.created_at.localeCompare(a.created_at)) };
  });
  app.get('/v1/actions/:id', async (req, reply) => (await store.get('actions', req.params.id)) || reply.code(404).send({ error: 'no such action' }));
  app.post('/v1/actions', {
    schema: { body: { type: 'object', required: ['type', 'reason'], additionalProperties: false, properties: {
      type: { type: 'string' }, target: { type: 'string' }, params: { type: 'object' }, reason: { type: 'string', maxLength: 1000 }, signal_id: { type: 'string', maxLength: 200 },
    } } },
  }, async (req, reply) => reply.code(201).send(await actions.propose(req.body, req.role)));
  const noteBody = { schema: { body: { type: ['object', 'null'], additionalProperties: false, properties: { note: { type: 'string', maxLength: 1000 } } } } };
  app.post('/v1/actions/:id/approve', { preHandler: ownerOnly, ...noteBody }, async req => actions.approve(req.params.id, req.body?.note));
  app.post('/v1/actions/:id/reject', { preHandler: ownerOnly, ...noteBody }, async req => actions.reject(req.params.id, req.body?.note));

  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cfg = loadConfig();
  const app = await buildApp({ cfg }).catch(e => { console.error(e.message); process.exit(1); });
  await app.listen({ port: cfg.port, host: cfg.host });
  app.log.info(`dry run: ${cfg.dryRun}; meta: ${cfg.meta.enabled}; gbp: ${cfg.gbp.enabled}`);
}
