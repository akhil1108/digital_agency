// The voice gate, server side. The rules live in public/team-rules.js, the same file the board loads,
// so the board's simulated gate and the API's real gate can't drift. Text actions (review replies, posts)
// are checked when proposed; failures block the proposal.

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const sandbox = {};
runInNewContext(readFileSync(new URL('../public/team-rules.js', import.meta.url), 'utf8'), sandbox, { filename: 'team-rules.js' });

export const { checkVoice, leadSignals } = sandbox.TeamRules;
