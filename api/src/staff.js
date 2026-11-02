// Agency staff: one key per person instead of everyone sharing API_KEY. A staff key acts with the agent role, plus a
// name and a role for permissions and the audit log:
//   admin   everything the agency can do: activate clients, issue owner keys, revoke links, manage staff
//   editor  the day-to-day: calendar, onboarding links, proposals; not keys, activation or staff
// Keys are shown once and stored as a hash. API_KEY stays as the agency key (scripts, agents, and the first admin).

import { createHash, randomBytes, randomUUID } from 'node:crypto';

const sha256 = s => createHash('sha256').update(s).digest('hex');
const HOUR = 3600e3;
const ROLES = ['admin', 'editor'];
const issue = () => { const key = `stf_${randomBytes(32).toString('base64url')}`; return { key, hash: sha256(key) }; };
const pub = ({ key_hash, ...s }) => s;

// Active staff by key hash, kept in memory so each request is one lookup.
export async function staffAuth(store, now) {
  const byHash = new Map((await store.list('staff')).filter(s => s.status === 'active').map(s => [s.key_hash, s]));
  return {
    find: hash => byHash.get(hash) || null,
    set: s => { for (const [h, x] of byHash) if (x.id === s.id) byHash.delete(h); if (s.status === 'active') byHash.set(s.key_hash, s); },
    // "Last used" is written at most once an hour, so reads don't each cost a disk write.
    touch: s => {
      const t = now();
      if (s.last_used_at && t - new Date(s.last_used_at) < HOUR) return;
      s.last_used_at = t.toISOString();
      store.update('staff', s.id, { last_used_at: s.last_used_at }).catch(() => {});
    },
  };
}

export function registerStaff(app, { store, now, team, adminOnly, audit }) {
  const at = () => now().toISOString();
  const person = async (req, reply) => {
    req.person = await store.get('staff', req.params.id);
    if (!req.person) return reply.code(404).send({ error: 'no such staff member' });
  };
  const self = req => req.actor.type === 'staff' && req.actor.id === req.person.id;
  const save = async (req, patch, ev) => {
    const s = await store.update('staff', req.person.id, { ...patch, history: [...req.person.history, { event: ev, at: at(), by: req.actor.name }] });
    team.set(s);
    return s;
  };

  app.get('/v1/staff', { preHandler: adminOnly }, async () => ({
    staff: (await store.list('staff')).sort((a, b) => a.name.localeCompare(b.name)).map(pub),
  }));

  app.post('/v1/staff', {
    preHandler: adminOnly,
    schema: { body: { type: 'object', required: ['name', 'role'], additionalProperties: false, properties: {
      name: { type: 'string', minLength: 1, maxLength: 80 }, email: { type: 'string', maxLength: 200, pattern: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$' }, role: { type: 'string', enum: ROLES },
    } } },
  }, async (req, reply) => {
    const { key, hash } = issue(), t = at();
    const s = await store.insert('staff', {
      id: `stf_${randomUUID().slice(0, 8)}`, name: req.body.name.trim(), email: req.body.email || null, role: req.body.role, status: 'active',
      key_hash: hash, created_at: t, last_used_at: null, history: [{ event: `added as ${req.body.role}`, at: t, by: req.actor.name }],
    });
    team.set(s);
    await audit(req, `added ${s.name} as ${s.role}`, { target: s.id });
    return reply.code(201).send({ staff: pub(s), key });
  });

  app.post('/v1/staff/:id', {
    preHandler: [adminOnly, person],
    schema: { body: { type: 'object', minProperties: 1, additionalProperties: false, properties: { role: { type: 'string', enum: ROLES }, name: { type: 'string', minLength: 1, maxLength: 80 } } } },
  }, async (req, reply) => {
    if (req.person.status !== 'active') return reply.code(409).send({ error: 'this person has been removed' });
    if (self(req) && req.body.role && req.body.role !== 'admin') return reply.code(409).send({ error: "you can't remove your own admin role; ask another admin" });
    const s = await save(req, req.body, req.body.role && req.body.role !== req.person.role ? `role changed to ${req.body.role}` : 'details changed');
    await audit(req, req.body.role ? `changed ${s.name}'s role to ${s.role}` : `changed ${s.name}'s details`, { target: s.id });
    return pub(s);
  });

  // A lost key: issue a new one; the old one stops at once.
  app.post('/v1/staff/:id/key', { preHandler: [adminOnly, person] }, async (req, reply) => {
    if (req.person.status !== 'active') return reply.code(409).send({ error: 'this person has been removed' });
    const { key, hash } = issue();
    const s = await save(req, { key_hash: hash }, 'new key issued');
    await audit(req, `issued a new key for ${s.name}`, { target: s.id });
    return { staff: pub(s), key };
  });

  app.post('/v1/staff/:id/remove', { preHandler: [adminOnly, person] }, async (req, reply) => {
    if (req.person.status !== 'active') return reply.code(409).send({ error: 'already removed' });
    if (self(req)) return reply.code(409).send({ error: "you can't remove yourself; ask another admin" });
    const s = await save(req, { status: 'removed' }, 'removed; key stopped');
    await audit(req, `removed ${s.name}`, { target: s.id });
    return pub(s);
  });
}
