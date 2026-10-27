// The voice gate and lead check, server side. The rules engine is public/team-rules.js, the same file the
// board loads, and the industry packs are packs/*.json, so the board and the API can't drift.

import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const sandbox = {};
runInNewContext(readFileSync(new URL('../public/team-rules.js', import.meta.url), 'utf8'), sandbox, { filename: 'team-rules.js' });
const { create } = sandbox.TeamRules;

const packDir = new URL('../packs/', import.meta.url);
export const PACKS = Object.fromEntries(readdirSync(packDir).filter(f => f.endsWith('.json'))
  .map(f => JSON.parse(readFileSync(new URL(f, packDir), 'utf8'))).map(p => [p.id, p]));

// rules: { packs: [ids], terms, banned, competitors, products } from a client's profile.
export function rulesFor(rules = {}) {
  const unknown = (rules.packs || []).filter(id => !PACKS[id]);
  if (unknown.length) throw new Error(`unknown industry pack(s): ${unknown.join(', ')} (have: ${Object.keys(PACKS).join(', ')})`);
  return create({ ...rules, packs: (rules.packs?.length ? rules.packs : ['general']).map(id => PACKS[id]) });
}
