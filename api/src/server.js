// Integrations API: one place for the board and the agents to read each client's Meta Ads and Google Business
// Profile, and to propose changes that run only after that client's owner approves them.

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { basename } from 'node:path';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { loadConfig, checkConfig } from './config.js';
import { openStore } from './store.js';
import { createMetaAdapter } from './adapters/meta.js';
import { createGbpAdapter } from './adapters/gbp.js';
import { deriveSignals } from './signals.js';
import { createActions, ActionError, ACTION_TYPES } from './actions.js';
import { rulesFor, PACKS } from './voice.js';
import { loadForm, submissionToProfile, DEFAULT_FORM } from './form.js';
import { apiEntry, validateProfile } from './profile.js';
import { registerPosts } from './posts.js';
import { registerHome } from './home.js';
import { registerStaff, staffAuth } from './staff.js';
import { UpstreamError } from './http.js';

const CACHE_MS = 5 * 60 * 1000;
// The owner approvals page, the onboarding form and the agency console: static files, served with a policy that allows nothing but this origin.
const PAGE = Object.fromEntries(['approve', 'onboard', 'admin'].flatMap(n => [
  [`/${n}`, [`${n}.html`, 'text/html; charset=utf-8']], [`/${n}.js`, [`${n}.js`, 'text/javascript; charset=utf-8']], [`/${n}.css`, [`${n}.css`, 'text/css; charset=utf-8']],
]));
const PAGE_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
};
const iso = d => d.toISOString().slice(0, 10);
const sha256 = s => createHash('sha256').update(s).digest('hex');
const DAY = 24 * 3600 * 1000;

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
  store ||= await openStore(cfg.dataDir);
  // Every client: those in clients.json (from the repo's profiles), plus those activated from the agency console,
  // which live in the store with only a hash of their owner key. A client in both keeps the repo's settings (the
  // profile there is the one the team edits) and, unless OWNER_KEY__<SLUG> is set, the key issued at activation.
  const registry = { ...cfg.clients };
  const live = Object.fromEntries((await store.list('clients')).filter(r => r.status === 'active').map(r => [r.slug, r]));
  for (const r of Object.values(live)) {
    registry[r.slug] = registry[r.slug] ? { ...registry[r.slug], ownerKeyHash: r.owner_key_hash } : { ...cfg.makeClient(r.slug, apiEntry(r.profile)), ownerKeyHash: r.owner_key_hash };
  }
  const problems = checkConfig({ ...cfg, clients: registry });
  if (problems.length) throw new Error(problems.join(' '));
  const clients = Object.fromEntries(Object.values(registry).map(c => [c.slug, clientContext(c, { cfg, store, fetchImpl, now })]));
  const formFile = cfg.onboardingForm || DEFAULT_FORM;
  const form = loadForm({ file: formFile, packs: PACKS });

  const app = Fastify({ logger: logger && { redact: ['req.headers.authorization'] }, bodyLimit: 64 * 1024, trustProxy: cfg.trustProxy });
  // Failed sign-ins and bad invite links, counted per address: 20 in 15 minutes and that address waits.
  // Keys are long random strings, so this is extra protection and keeps logs quiet, not the main defence.
  const failures = new Map(), WINDOW = 15 * 60 * 1000, LIMIT = 20;
  const blocked = ip => { const f = failures.get(ip); return f && now() - f.since < WINDOW && f.count >= LIMIT; };
  const failed = ip => {
    const f = failures.get(ip), t = now();
    if (!f || t - f.since >= WINDOW) failures.set(ip, { since: t, count: 1 }); else f.count++;
    if (failures.size > 10000) for (const [k, v] of failures) if (t - v.since >= WINDOW) failures.delete(k);
  };
  app.addHook('onRequest', async (req, reply) => {
    if ((req.url.startsWith('/v1/') || req.url.startsWith('/onboard/api')) && blocked(req.ip)) return reply.code(429).send({ error: 'Too many failed attempts. Try again in 15 minutes.' });
  });
  app.addHook('onResponse', async (req, reply) => { if (reply.statusCode === 401) failed(req.ip); });
  await app.register(cors, { origin: cfg.corsOrigins.length ? cfg.corsOrigins : false, allowedHeaders: ['Authorization', 'Content-Type'], methods: ['GET', 'POST'] });

  // Auth: Bearer <API_KEY> is the agency's agent role (read + propose, every client).
  // Bearer <owner key> is that client's owner (read, propose, approve and reject, that client only): either
  // OWNER_KEY__SLUG from the environment, or a key issued by the agency console, checked against its hash.
  const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
  // Bearer <staff key> is one person at the agency (see staff.js): the agent role, plus a name and a role
  // (admin or editor) for permissions and the audit log. API_KEY itself acts as an admin.
  // req.actor says who did something, for histories and the audit log.
  const team = await staffAuth(store, now);
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/v1/')) return;
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const h = token && sha256(token);
    const owner = token && Object.values(registry).find(c => c.ownerKey ? same(token, c.ownerKey) : c.ownerKeyHash && same(h, c.ownerKeyHash));
    const person = token && !owner && team.find(h);
    if (owner) { req.role = 'owner'; req.client = owner.slug; req.actor = { type: 'owner', id: owner.slug, name: `${owner.name} (owner)`, role: 'owner' }; }
    else if (person) { req.role = 'agent'; req.actor = { type: 'staff', id: person.id, name: person.name, role: person.role }; team.touch(person); }
    else if (token && same(token, cfg.apiKey)) { req.role = 'agent'; req.actor = { type: 'agency', id: 'agency-key', name: 'Agency key', role: 'admin' }; }
    else return reply.code(401).send({ error: 'missing or invalid API key' });
  });
  // Who did what, for the audit log (agency side: staff and the agency key; owners' decisions too).
  const audit = (req, action, extra = {}) => store.insert('audit', { id: `aud_${randomUUID()}`, at: now().toISOString(), actor: req.actor, action, ...extra });
  const visible = req => Object.values(clients).filter(c => req.role === 'agent' || c.slug === req.client);
  // Resolve :client; an owner can only reach their own. Unknown and forbidden look the same, so slugs don't leak.
  const client = async (req, reply) => {
    const c = clients[req.params.client];
    if (!c || (req.role === 'owner' && req.client !== c.slug)) return reply.code(404).send({ error: 'no such client' });
    req.ctx = c;
  };
  const ownerOnly = async (req, reply) => { if (req.role !== 'owner') return reply.code(403).send({ error: "only the client's owner key can approve or reject" }); };
  const agentOnly = async (req, reply) => { if (req.role !== 'agent') return reply.code(403).send({ error: "only the agency's agent key can do this" }); };
  // Activating clients, owner keys, revoking links and managing staff: admins and the agency key only.
  const adminOnly = async (req, reply) => {
    if (req.role !== 'agent') return reply.code(403).send({ error: "only the agency's agent key can do this" });
    if (req.actor.role !== 'admin') return reply.code(403).send({ error: 'only an agency admin can do this' });
  };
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

  const summary = c => ({
    slug: c.slug, name: c.name, platforms: { meta: Boolean(c.meta), gbp: Boolean(c.gbp) }, channels: c.cfg.channels || [],
    // live: activated from the console (not in the repo yet, or both); ownerKey: where the owner's key comes from.
    live: Boolean(live[c.slug]), inRepo: Boolean(cfg.clients[c.slug]), ownerKey: registry[c.slug].ownerKey ? 'environment' : 'issued',
  });
  app.get('/v1/whoami', async req => ({ role: req.role, client: req.client || null, clients: visible(req).map(summary), ...(req.role === 'agent' ? { staff: req.actor } : {}) }));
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
  }, async (req, reply) => {
    const a = await req.ctx.actions.propose(req.body, req.role);
    await audit(req, 'proposed a change', { client: req.ctx.slug, target: a.id, detail: a.summary });
    return reply.code(201).send(a);
  });
  const noteBody = { schema: { body: { type: ['object', 'null'], additionalProperties: false, properties: { note: { type: 'string', maxLength: 1000 } } } } };
  const ownerDecides = verb => async req => {
    const a = await req.ctx.actions[verb](req.params.id, req.body?.note);
    await audit(req, verb === 'approve' ? 'approved a change' : 'rejected a change', { client: req.ctx.slug, target: a.id, detail: a.summary });
    return a;
  };
  app.post(`${C}/actions/:id/approve`, { preHandler: [client, ownerOnly, action], ...noteBody }, ownerDecides('approve'));
  app.post(`${C}/actions/:id/reject`, { preHandler: [client, ownerOnly, action], ...noteBody }, ownerDecides('reject'));

  // ---------- Onboarding ----------
  // The agency (agent key) creates an invite link; the business fills the form at /onboard with that link
  // alone. The token is in the link's #fragment, so it never reaches server logs; only its hash is stored.
  const listed = ({ token_hash, answers, profile, ...r }) => ({ ...r, name: profile?.name || answers?.name || null });
  const full = ({ token_hash, ...r }) => r;
  const event = (r, ev, extra = {}) => ({ ...extra, history: [...r.history, { event: ev, at: now().toISOString() }] });

  app.post('/v1/onboarding/invites', {
    preHandler: agentOnly,
    schema: { body: { type: ['object', 'null'], additionalProperties: false, properties: { label: { type: 'string', maxLength: 200 }, days: { type: 'integer', minimum: 1, maximum: 60 } } } },
  }, async (req, reply) => {
    const token = randomBytes(32).toString('base64url'), at = now();
    const rec = await store.insert('onboarding', {
      id: `onb_${randomUUID()}`, token_hash: sha256(token), label: req.body?.label || '', status: 'open',
      created_at: at.toISOString(), expires_at: new Date(at.getTime() + (req.body?.days || 14) * DAY).toISOString(),
      answers: null, profile: null, saved_at: null, submitted_at: null, history: [{ event: 'invited', at: at.toISOString() }],
    });
    const base = cfg.publicUrl || `${req.protocol}://${req.headers.host}`;
    await audit(req, 'created an onboarding link', { target: rec.id, detail: rec.label });
    return reply.code(201).send({ ...listed(rec), url: `${base}/onboard#${token}` });
  });
  // The live form as the business sees it, for the agency console's preview.
  app.get('/v1/onboarding/form', { preHandler: agentOnly }, async () => ({ file: basename(String(formFile instanceof URL ? formFile.pathname : formFile)), form }));
  app.get('/v1/onboarding', { preHandler: agentOnly }, async () => ({
    onboarding: (await store.list('onboarding')).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(listed),
  }));
  const onboarding = async (req, reply) => {
    req.onb = await store.get('onboarding', req.params.id);
    if (!req.onb) return reply.code(404).send({ error: 'no such onboarding' });
  };
  app.get('/v1/onboarding/:id', { preHandler: [agentOnly, onboarding] }, async req => full(req.onb));
  // team-api.mjs import marks it once the profile is written; the form is read-only after that.
  app.post('/v1/onboarding/:id/imported', { preHandler: [agentOnly, onboarding] }, async (req, reply) => {
    if (req.onb.status !== 'submitted') return reply.code(409).send({ error: `it is ${req.onb.status}, not submitted` });
    await audit(req, 'imported an onboarding form', { target: req.onb.id, detail: req.onb.profile?.name });
    return full(await store.update('onboarding', req.onb.id, event(req.onb, 'imported', { status: 'imported' })));
  });
  app.post('/v1/onboarding/:id/revoke', { preHandler: [adminOnly, onboarding] }, async req => {
    await audit(req, 'revoked an onboarding link', { target: req.onb.id, detail: req.onb.profile?.name || req.onb.label });
    return full(await store.update('onboarding', req.onb.id, event(req.onb, 'revoked', { status: 'revoked' })));
  });

  // The business's side: the invite token is its only credential.
  const invite = async (req, reply) => {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const h = token && sha256(token);
    const rec = h && (await store.list('onboarding')).find(r => r.token_hash.length === h.length && timingSafeEqual(Buffer.from(r.token_hash), Buffer.from(h)));
    if (!rec || rec.status === 'revoked') return reply.code(401).send({ error: 'This link is not valid. Ask the team for a new one.' });
    if (rec.status !== 'imported' && new Date(rec.expires_at) <= now()) return reply.code(410).send({ error: 'This link has expired. Ask the team for a new one.' });
    req.onb = rec;
  };
  const formState = r => ({ form, answers: r.answers || {}, status: r.status, saved_at: r.saved_at, submitted_at: r.submitted_at, expires_at: r.expires_at });
  app.get('/onboard/api', { preHandler: invite }, async req => formState(req.onb));
  app.post('/onboard/api', {
    preHandler: invite, bodyLimit: 256 * 1024,
    schema: { body: { type: 'object', required: ['answers'], additionalProperties: false, properties: { answers: { type: 'object' }, submit: { type: 'boolean' } } } },
  }, async (req, reply) => {
    if (req.onb.status === 'imported') return reply.code(409).send({ error: 'The team has already imported your answers. Contact them to change anything.' });
    const answers = req.body.answers, at = now().toISOString();
    if (JSON.stringify(answers).length > 200 * 1024) return reply.code(413).send({ error: 'That is more than the form can hold. Shorten the longest answers.' });
    if (!req.body.submit) return formState(await store.update('onboarding', req.onb.id, { answers, saved_at: at }));
    const { errors, profile } = submissionToProfile(form, answers, { packIds: Object.keys(PACKS), now: now() });
    if (Object.keys(errors).length) {
      await store.update('onboarding', req.onb.id, { answers, saved_at: at });
      return reply.code(422).send({ error: 'Some answers need a fix before sending.', errors });
    }
    return formState(await store.update('onboarding', req.onb.id, event(req.onb, 'submitted', { answers, profile, status: 'submitted', saved_at: at, submitted_at: at })));
  });

  registerPosts(app, { C, store, now, client, agentOnly, ownerOnly, audit });
  registerHome(app, { C, store, now, client });
  registerStaff(app, { store, now, team, adminOnly, audit });
  // Everything the server stores, for `team-api.mjs backup`. It holds key hashes and clients' data: keep it safe.
  app.get('/v1/backup', { preHandler: adminOnly }, async req => {
    await audit(req, 'downloaded a backup');
    return { kind: 'smat-backup', version: 1, at: now().toISOString(), collections: await store.dump() };
  });
  app.get('/v1/audit', {
    preHandler: adminOnly,
    schema: { querystring: { type: 'object', additionalProperties: false, properties: { client: { type: 'string', maxLength: 40 }, actor: { type: 'string', maxLength: 80 }, limit: { type: 'integer', minimum: 1, maximum: 1000 } } } },
  }, async req => {
    const { client: c, actor, limit = 200 } = req.query;
    const rows = (await store.list('audit')).filter(r => (!c || r.client === c) && (!actor || r.actor?.id === actor));
    // Newest first; entries from the same moment keep the order they happened in, newest first too.
    return { audit: rows.reverse().sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit) };
  });

  // ---------- Live clients ----------
  // Activating a sent form makes the business a client right away: no import, no redeploy. Its owner key is
  // shown once and only its hash is kept. `team-api.mjs sync` then copies the profile into the repo for the
  // research and the Brand OS.
  const issueKey = () => { const k = `own_${randomBytes(32).toString('base64url')}`; return { key: k, hash: sha256(k) }; };
  const approveUrl = req => `${cfg.publicUrl || `${req.protocol}://${req.headers.host}`}/approve`;
  app.post('/v1/onboarding/:id/activate', {
    preHandler: [adminOnly, onboarding],
    schema: { body: { type: ['object', 'null'], additionalProperties: false, properties: { slug: { type: 'string', pattern: '^[a-z0-9]+(-[a-z0-9]+)*$', maxLength: 40 } } } },
  }, async (req, reply) => {
    const onb = req.onb;
    if (onb.status !== 'submitted') return reply.code(409).send({ error: `it is ${onb.status}; only a sent form can be activated` });
    const profile = { ...onb.profile, slug: req.body?.slug || onb.profile.slug, updatedAt: now().toISOString().slice(0, 10) };
    if (registry[profile.slug]) return reply.code(409).send({ error: `a client called "${profile.slug}" already exists; choose another slug`, slug: profile.slug });
    const problems = validateProfile(profile, { packIds: Object.keys(PACKS) });
    if (problems.length) return reply.code(422).send({ error: problems.join('; ') });
    const { key, hash } = issueKey(), at = now().toISOString();
    // Claimed before the first await, so two activations can't take the same slug.
    const c = registry[profile.slug] = { ...cfg.makeClient(profile.slug, apiEntry(profile)), ownerKeyHash: hash };
    live[profile.slug] = await store.insert('clients', {
      id: profile.slug, slug: profile.slug, name: profile.name, status: 'active', profile, owner_key_hash: hash,
      onboarding_id: onb.id, created_at: at, history: [{ event: 'activated', at }],
    });
    clients[profile.slug] = clientContext(c, { cfg, store, fetchImpl, now });
    await store.update('onboarding', onb.id, event(onb, 'activated', { status: 'imported', client: profile.slug }));
    await audit(req, 'activated a client and issued its owner key', { client: profile.slug, target: onb.id, detail: profile.name });
    return reply.code(201).send({ client: summary(clients[profile.slug]), owner_key: key, approve_url: approveUrl(req) });
  });
  // A lost or leaked owner key: issue a new one; the old one stops working at once.
  app.post(`${C}/owner-key`, { preHandler: [adminOnly, client] }, async (req, reply) => {
    const c = registry[req.ctx.slug];
    if (c.ownerKey) return reply.code(409).send({ error: `This owner's key is set in the server's environment (OWNER_KEY__${req.ctx.slug.toUpperCase().replace(/-/g, '_')}); change it there.` });
    const { key, hash } = issueKey(), r = live[c.slug];
    c.ownerKeyHash = hash;
    live[c.slug] = await store.update('clients', r.id, { owner_key_hash: hash, history: [...r.history, { event: 'owner key replaced', at: now().toISOString(), by: req.actor.name }] });
    await audit(req, 'issued a new owner key', { client: c.slug, detail: c.name });
    return { client: summary(req.ctx), owner_key: key, approve_url: approveUrl(req) };
  });
  // The profile a live client was activated with, for `team-api.mjs sync` (agent) and the owner's own reference.
  app.get(`${C}/profile`, { preHandler: client }, async (req, reply) => {
    const r = live[req.ctx.slug];
    if (!r) return reply.code(404).send({ error: "this client's profile is in the repo (clients/<slug>/profile.json), not on the server" });
    return { slug: r.slug, created_at: r.created_at, onboarding_id: r.onboarding_id, profile: r.profile };
  });

  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cfg = loadConfig();
  const app = await buildApp({ cfg }).catch(e => { console.error(e.message); process.exit(1); });
  await app.listen({ port: cfg.port, host: cfg.host });
  const list = Object.values(cfg.clients).map(c => `${c.slug} (meta: ${c.meta.enabled}, gbp: ${c.gbp.enabled})`);
  app.log.info(`dry run: ${cfg.dryRun}; clients: ${list.length ? list.join(', ') : 'none (run scripts/build-clients.mjs)'}`);
}
