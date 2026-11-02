// The content calendar, per client. Departments and the agency team put posts on it (agent key); each post is
// checked against the client's voice gate when it is saved; every post that passes waits for the owner, who
// approves or rejects it on /approve (owner key). Nothing here publishes: Publishing & Social posts approved
// items and marks them published, which is what "nothing publishes without the owner" means for content.
//
//   held            failed the voice gate; the team rewrites it (owners don't see these)
//   awaiting_owner  passed the voice gate; the owner decides
//   approved        the owner said yes; ready to post at its time
//   rejected        the owner said no (with a note); editing it sends it back to the owner
//   published       posted; the team records where
//   cancelled       taken off the calendar

import { randomUUID } from 'node:crypto';
import { CHANNEL_IDS } from './channels.js';

export const DEPARTMENTS = ['search-visibility', 'market-radar', 'content-engine', 'creative-studio', 'publishing-social', 'reviews-reputation', 'leads-conversations', 'results-roi'];
const EDITABLE = ['held', 'awaiting_owner', 'approved', 'rejected'];
const day = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

const fields = {
  channel: { type: 'string', maxLength: 40 },
  text: { type: 'string', minLength: 1, maxLength: 3000 },
  scheduled_for: { type: 'string', maxLength: 40 },
  media: { type: 'string', maxLength: 500 },
  product: { type: 'string', maxLength: 120 },
  dept: { type: 'string', enum: DEPARTMENTS },
  note: { type: 'string', maxLength: 1000 },
};

export function registerPosts(app, { C, store, now, client, agentOnly, ownerOnly, audit }) {
  const at = () => now().toISOString();
  const bad = (reply, error) => reply.code(400).send({ error });

  // Checks the parts a JSON schema can't: the client's own channels, a real time, no TikTok.
  function invalid(ctx, b) {
    if (b.channel !== undefined) {
      if (/tiktok/i.test(b.channel)) return "TikTok isn't used (it isn't available in India)";
      const allowed = ctx.cfg.channels?.length ? ctx.cfg.channels : CHANNEL_IDS;
      if (!allowed.includes(b.channel)) return `channel must be one of ${ctx.name}'s channels: ${allowed.join(', ')}`;
    }
    if (b.scheduled_for !== undefined && (Number.isNaN(Date.parse(b.scheduled_for)) || !/T\d{2}:\d{2}/.test(b.scheduled_for)))
      return 'scheduled_for must be a date and time, e.g. 2026-11-05T18:30:00+05:30';
    if (b.text !== undefined && !b.text.trim()) return 'text is empty';
    return null;
  }
  // The voice gate decides where a post goes: held for the team, or to the owner.
  const gate = (ctx, text) => {
    const v = ctx.rules.checkVoice(text);
    return { voice: { pass: v.pass, fails: v.fails, promise: v.promise, promises: v.promises }, status: v.pass ? 'awaiting_owner' : 'held' };
  };
  const view = (req, p) => req.role === 'owner' ? (({ history, ...rest }) => rest)(p) : p;

  app.post(`${C}/check`, {
    preHandler: client,
    schema: { body: { type: 'object', required: ['text'], additionalProperties: false, properties: { text: fields.text } } },
  }, async req => ({ voice: req.ctx.rules.checkVoice(req.body.text), lead: req.ctx.rules.leadSignals(req.body.text) }));

  app.get(`${C}/posts`, { preHandler: client }, async (req, reply) => {
    const { from, to, status } = req.query;
    if ((from && !day(from)) || (to && !day(to))) return bad(reply, 'from and to are dates: YYYY-MM-DD');
    // Days are Indian days: a post at 01:00 IST on the 5th belongs to the 5th.
    const lo = from ? Date.parse(`${from}T00:00:00+05:30`) : -Infinity, hi = to ? Date.parse(`${to}T23:59:59.999+05:30`) : Infinity;
    const posts = (await store.list('posts')).filter(p => p.client === req.ctx.slug
      && (req.role !== 'owner' || !['held', 'cancelled'].includes(p.status))
      && (!status || p.status === status)
      && Date.parse(p.scheduled_for) >= lo && Date.parse(p.scheduled_for) <= hi);
    return { posts: posts.sort((a, b) => Date.parse(a.scheduled_for) - Date.parse(b.scheduled_for)).map(p => view(req, p)) };
  });

  app.post(`${C}/posts`, {
    preHandler: [agentOnly, client],
    schema: { body: { type: 'object', required: ['channel', 'text', 'scheduled_for'], additionalProperties: false, properties: fields } },
  }, async (req, reply) => {
    const err = invalid(req.ctx, req.body);
    if (err) return bad(reply, err);
    const { note, ...b } = req.body, g = gate(req.ctx, b.text), t = at();
    const post = await store.insert('posts', {
      id: `post_${randomUUID()}`, client: req.ctx.slug, ...b, scheduled_for: new Date(b.scheduled_for).toISOString(),
      status: g.status, voice: g.voice, owner_note: null, url: null, created_at: t, updated_at: t,
      history: [{ event: g.status === 'held' ? 'held by the voice gate' : 'sent to the owner', at: t, by: req.actor.name, ...(note ? { note } : {}) }],
    });
    await audit(req, `added a post on ${b.channel} (${g.status === 'held' ? 'held by the voice gate' : 'sent to the owner'})`, { client: req.ctx.slug, target: post.id });
    return reply.code(201).send(post);
  });

  const post = async (req, reply) => {
    const p = await store.get('posts', req.params.id);
    if (!p || p.client !== req.ctx.slug || (req.role === 'owner' && ['held', 'cancelled'].includes(p.status))) return reply.code(404).send({ error: 'no such post' });
    req.post = p;
  };
  // Every change records who made it, in the post's history and in the audit log.
  const move = async (req, patch, event, note) => {
    const p = req.post;
    const out = await store.update('posts', p.id, { ...patch, updated_at: at(), history: [...p.history, { event, at: at(), by: req.actor.name, ...(note ? { note } : {}) }] });
    await audit(req, `post: ${event}`, { client: req.ctx.slug, target: p.id });
    return out;
  };

  app.get(`${C}/posts/:id`, { preHandler: [client, post] }, async req => view(req, req.post));

  // Edit: the voice gate runs again on new text, and any change sends the post back to the owner.
  app.post(`${C}/posts/:id`, {
    preHandler: [agentOnly, client, post],
    schema: { body: { type: 'object', minProperties: 1, additionalProperties: false, properties: fields } },
  }, async (req, reply) => {
    const p = req.post;
    if (!EDITABLE.includes(p.status)) return reply.code(409).send({ error: `it is ${p.status}; it can't be changed` });
    const err = invalid(req.ctx, req.body);
    if (err) return bad(reply, err);
    const { note, ...b } = req.body;
    if (b.scheduled_for) b.scheduled_for = new Date(b.scheduled_for).toISOString();
    const g = gate(req.ctx, b.text ?? p.text);
    const ev = g.status === 'held' ? 'edited; held by the voice gate' : p.status === 'approved' ? 'edited after approval; sent to the owner again' : 'edited; sent to the owner';
    return move(req, { ...b, status: g.status, voice: g.voice, owner_note: null }, ev, note);
  });

  app.post(`${C}/posts/:id/cancel`, { preHandler: [agentOnly, client, post] }, async (req, reply) => {
    if (['published', 'cancelled'].includes(req.post.status)) return reply.code(409).send({ error: `it is already ${req.post.status}` });
    return move(req, { status: 'cancelled' }, 'cancelled', req.body?.note);
  });

  app.post(`${C}/posts/:id/published`, {
    preHandler: [agentOnly, client, post],
    schema: { body: { type: ['object', 'null'], additionalProperties: false, properties: { url: { type: 'string', pattern: '^https?://\\S+$', maxLength: 500 }, note: fields.note } } },
  }, async (req, reply) => {
    if (req.post.status !== 'approved') return reply.code(409).send({ error: `only an approved post can be marked published (it is ${req.post.status})` });
    return move(req, { status: 'published', url: req.body?.url || null }, 'published', req.body?.note);
  });

  const decide = (status, ev) => async (req, reply) => {
    if (req.post.status !== 'awaiting_owner') return reply.code(409).send({ error: `it is ${req.post.status}, not waiting for you` });
    const note = req.body?.note || null;
    return view(req, await move(req, { status, owner_note: note }, ev, note));
  };
  const noteBody = { schema: { body: { type: ['object', 'null'], additionalProperties: false, properties: { note: fields.note } } } };
  app.post(`${C}/posts/:id/approve`, { preHandler: [client, ownerOnly, post], ...noteBody }, decide('approved', 'approved by the owner'));
  app.post(`${C}/posts/:id/reject`, { preHandler: [client, ownerOnly, post], ...noteBody }, decide('rejected', 'rejected by the owner'));
}
