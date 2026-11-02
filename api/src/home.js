// The owner's home on /approve: what waits for them, this week's posts, ad spend against the cap, and reviews,
// in one call. Built from the same data the agency sees; a platform that isn't connected or is failing is
// reported in its own section instead of failing the page.

import { metaSummary } from './signals.js';

const IST = 5.5 * 3600e3;
// Monday 00:00 to Sunday 23:59:59 of this week, India time, as instants.
export function istWeek(t) {
  const local = new Date(t.getTime() + IST), dow = (local.getUTCDay() + 6) % 7;
  const start = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - dow) - IST;
  return { from: new Date(start), to: new Date(start + 7 * 864e5 - 1) };
}

export function registerHome(app, { C, store, now, client }) {
  app.get(`${C}/home`, { preHandler: client }, async req => {
    const ctx = req.ctx, t = now(), week = istWeek(t);
    const [posts, actions, data] = await Promise.all([store.list('posts'), store.list('actions'), ctx.boardData()]);
    const mine = posts.filter(p => p.client === ctx.slug);
    const thisWeek = mine.filter(p => !['held', 'cancelled'].includes(p.status) && Date.parse(p.scheduled_for) >= week.from && Date.parse(p.scheduled_for) <= week.to)
      .sort((a, b) => Date.parse(a.scheduled_for) - Date.parse(b.scheduled_for))
      .map(({ history, ...p }) => p);
    const count = s => thisWeek.filter(p => p.status === s).length;

    let ads = { connected: false };
    if (data.meta?.error) ads = { connected: true, error: data.meta.error };
    else if (data.meta) {
      const s = metaSummary(data.meta), cap = ctx.cfg.metaMonthlyCap || 0;
      ads = {
        connected: true, currency: s.currency, spend: s.spend, leads: s.leads, cpl: s.cpl,
        cap: cap || null, pct: cap ? s.spend / cap : null, holdPct: ctx.cfg.holdPct,
        active: s.active.length, month: data.meta.monthToDate.from.slice(0, 7),
      };
    }

    let reviews = { connected: false };
    if (data.gbp?.error) reviews = { connected: true, error: data.gbp.error };
    else if (data.gbp) {
      const rs = data.gbp.reviews || [], rated = rs.filter(r => r.stars);
      reviews = {
        connected: true, count: rated.length,
        average: rated.length ? rated.reduce((a, r) => a + r.stars, 0) / rated.length : null,
        unanswered_low: rs.filter(r => r.stars && r.stars <= 3 && !r.reply).length,
        latest: rs.slice(0, 5).map(r => ({ stars: r.stars, reviewer: r.reviewer, comment: r.comment || '', created: r.created || null, replied: Boolean(r.reply) })),
      };
    }

    return {
      client: ctx.slug, name: ctx.name, fetchedAt: data.fetchedAt,
      week: { from: week.from.toISOString(), to: week.to.toISOString() },
      waiting: {
        posts: mine.filter(p => p.status === 'awaiting_owner').length,
        changes: actions.filter(a => a.client === ctx.slug && a.status === 'pending').length,
      },
      posts: { total: thisWeek.length, published: count('published'), approved: count('approved'), awaiting: count('awaiting_owner'), rejected: count('rejected'), list: thisWeek },
      ads, reviews,
    };
  });
}
