// The approval flow from CLAUDE.md, enforced in the API, per client: anything that changes a platform is first
// proposed (agent key or the client's owner key), lands as `pending`, and only runs when that client's owner
// approves it. Text actions must pass the client's voice gate (base rules, industry packs, never-list,
// competitors) to be proposed at all. With DRY_RUN on (the default), approval records and sends nothing.

import { randomUUID } from 'node:crypto';
import { metaSummary } from './signals.js';

export class ActionError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

const idRule = v => typeof v === 'string' && /^[A-Za-z0-9_\-./]{1,200}$/.test(v);

// Each type: which platform, how to validate, what to check, and how to run it.
export const ACTION_TYPES = {
  'meta.pause': {
    platform: 'meta', summary: (a, t) => `Pause ${t}`,
    validate: a => { if (!idRule(a.target)) throw new ActionError(400, 'target must be a Meta ad, ad set or campaign id'); },
    run: (ctx, a) => ctx.meta.setStatus(a.target, 'PAUSED'),
  },
  'meta.resume': {
    platform: 'meta', summary: (a, t) => `Resume ${t}`,
    validate: a => { if (!idRule(a.target)) throw new ActionError(400, 'target must be a Meta ad, ad set or campaign id'); },
    checks: budgetChecks,
    run: (ctx, a) => ctx.meta.setStatus(a.target, 'ACTIVE'),
  },
  'meta.set_daily_budget': {
    platform: 'meta', summary: (a, t, cur) => `Set the daily budget of ${t} to ${cur ? cur + ' ' : ''}${a.params.amount.toLocaleString('en-US')}`,
    validate: a => {
      if (!idRule(a.target)) throw new ActionError(400, 'target must be a Meta ad set or campaign id');
      if (!(typeof a.params?.amount === 'number' && a.params.amount > 0 && a.params.amount < 1e9)) throw new ActionError(400, 'params.amount must be a positive number in the account currency');
    },
    checks: budgetChecks,
    run: async (ctx, a) => ctx.meta.setDailyBudget(a.target, a.params.amount, (await ctx.boardData()).meta?.currency),
  },
  'gbp.reply_review': {
    platform: 'gbp', summary: (a, t) => `Reply to ${t}`,
    validate: a => {
      if (!idRule(a.target)) throw new ActionError(400, 'target must be a review id');
      textRule(a.params?.comment, 4096, 'params.comment');
    },
    checks: (ctx, a) => voiceChecks(ctx, a.params.comment),
    run: (ctx, a) => ctx.gbp.replyToReview(a.target, a.params.comment),
  },
  'gbp.create_post': {
    platform: 'gbp', summary: a => `Publish a Business Profile post`,
    validate: a => {
      textRule(a.params?.summary, 1500, 'params.summary');
      if (a.params.url !== undefined && !/^https:\/\/\S+$/.test(a.params.url)) throw new ActionError(400, 'params.url must be an https URL');
    },
    checks: (ctx, a) => voiceChecks(ctx, a.params.summary),
    run: (ctx, a) => ctx.gbp.createPost({ summary: a.params.summary, url: a.params.url }),
  },
};

// Names for the owner, looked up from the cached board data: "ad AS1_..." beats "object 222".
// Falls back to the raw id when the data is unavailable or the target isn't in it.
async function describeTarget(ctx, a) {
  if (!a.target) return { label: null, currency: null };
  let data = null;
  try { data = await ctx.boardData(); } catch {}
  if (a.type.startsWith('meta.')) {
    const m = data?.meta && !data.meta.error ? data.meta : null, cur = m?.currency || null;
    const c = m?.monthToDate.campaigns.find(r => r.campaign_id === a.target);
    if (c) return { label: `campaign ${c.campaign}`, currency: cur };
    const ad = m?.adsDaily.rows.find(r => r.ad_id === a.target);
    if (ad) return { label: `ad ${ad.ad_name} (${ad.adset_name})`, currency: cur };
    const set = m?.adsDaily.rows.find(r => r.adset_id === a.target);
    if (set) return { label: `ad set ${set.adset_name}`, currency: cur };
    return { label: `Meta object ${a.target}`, currency: cur };
  }
  const r = data?.gbp && !data.gbp.error ? data.gbp.reviews.find(x => x.review_id === a.target) : null;
  return { label: r ? `${r.reviewer}'s ${r.stars}-star review` : `review ${a.target}`, currency: null };
}

function textRule(v, max, name) {
  if (typeof v !== 'string' || !v.trim()) throw new ActionError(400, `${name} is required`);
  if (v.length > max) throw new ActionError(400, `${name} is longer than ${max} characters`);
}

// Voice failures block the proposal; a promise is allowed but flagged for the owner.
function voiceChecks(ctx, text) {
  const v = ctx.rules.checkVoice(text);
  if (!v.pass) throw new ActionError(422, "It doesn't sound like the brand, so it doesn't go out.", { voice: v.fails });
  return v.promise ? [{ level: 'warn', check: 'promise', message: `Reads like a promise (${v.promises.join(', ')}).` }] : [];
}

async function budgetChecks(ctx) {
  if (!ctx.cfg.metaMonthlyCap) return [{ level: 'warn', check: 'budget', message: `No monthly Meta cap is set for ${ctx.name} in its profile, so this spend change needs the owner's judgement.` }];
  const data = await ctx.boardData();
  if (!data.meta || data.meta.error) return [{ level: 'warn', check: 'budget', message: 'Could not read current Meta spend.' }];
  const s = metaSummary(data.meta), pct = s.spend / ctx.cfg.metaMonthlyCap * 100;
  return pct >= ctx.cfg.holdPct
    ? [{ level: 'warn', check: 'budget', message: `Month-to-date spend is ${Math.round(pct)}% of the cap, at or past the ${ctx.cfg.holdPct}% hold line.` }]
    : [{ level: 'ok', check: 'budget', message: `Month-to-date spend is ${Math.round(pct)}% of the cap.` }];
}

export function createActions(ctx) {
  const { store } = ctx;
  const event = (type, role, note) => ({ at: new Date().toISOString(), event: type, by: role, ...(note ? { note } : {}) });
  const claimed = new Set();

  const api = {
    async propose(input, role) {
      const def = ACTION_TYPES[input?.type];
      if (!def) throw new ActionError(400, `type must be one of: ${Object.keys(ACTION_TYPES).join(', ')}`);
      if (!ctx[def.platform]) throw new ActionError(503, `${def.platform} is not configured`);
      if (typeof input.reason !== 'string' || !input.reason.trim()) throw new ActionError(400, 'reason is required: say why this change is needed');
      const a = { type: input.type, target: input.target, params: input.params || {} };
      def.validate(a);
      const checks = def.checks ? await def.checks(ctx, a) : [];
      const { label, currency } = await describeTarget(ctx, a);
      return store.insert('actions', {
        id: randomUUID(), client: ctx.slug, status: 'pending', type: a.type, platform: def.platform, target: a.target ?? null, target_label: label, params: a.params,
        summary: def.summary(a, label, currency), reason: input.reason.trim(), signal_id: input.signal_id || null, checks,
        created_at: new Date().toISOString(), history: [event('proposed', role)],
      });
    },

    async approve(id, note) {
      // Claim synchronously, before any await, so two approvals arriving together can't both run it.
      if (claimed.has(id)) throw new ActionError(409, 'action is already being approved');
      claimed.add(id);
      try { return await runApproved(id, note); } finally { claimed.delete(id); }
    },

    async reject(id, note) {
      if (claimed.has(id)) throw new ActionError(409, 'action is being approved');
      const a = await store.get('actions', id);
      if (!a) throw new ActionError(404, 'no such action');
      if (a.status !== 'pending') throw new ActionError(409, `action is ${a.status}, not pending`);
      return store.update('actions', id, { status: 'rejected', history: [...a.history, event('rejected', 'owner', note)] });
    },
  };

  async function runApproved(id, note) {
    const a = await store.get('actions', id);
    if (!a) throw new ActionError(404, 'no such action');
    if (a.status !== 'pending') throw new ActionError(409, `action is ${a.status}, not pending`);
    await store.update('actions', id, { status: 'running', history: [...a.history, event('approved', 'owner', note)] });
    const finish = async (patch, ev) => store.update('actions', id, { ...patch, finished_at: new Date().toISOString(), history: [...(await store.get('actions', id)).history, ev] });
    if (ctx.cfg.dryRun) return finish({ status: 'dry_run' }, event('dry_run', 'system', 'DRY_RUN is on: nothing was sent'));
    try {
      const result = await ACTION_TYPES[a.type].run(ctx, a);
      ctx.invalidate?.();
      return finish({ status: 'executed', result: result ?? null }, event('executed', 'system'));
    } catch (e) {
      return finish({ status: 'failed', error: e.message }, event('failed', 'system', e.message));
    }
  }

  return api;
}
