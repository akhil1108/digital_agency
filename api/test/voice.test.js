import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkVoice, leadSignals } from '../src/voice.js';

const BANNED = ['mega sale', 'no.1', 'unbeatable'];

// [text, passes the voice gate, flagged as a promise], per brand-os/brand-brain/tone-rules.md.
const CASES = [
  // Routine interiors copy passes and isn't flagged.
  ['Moving into your new 3BHK? Let us plan wardrobes around how you use the room.', true, false],
  ['A 3BHK wardrobe we finished in HSR Layout', true, false],
  ['Acrylic or HPL shutters on BWP plywood', true, false],
  ['Soft-close MDF shutters with LED profile lights, BWR and WPC options in BTM', true, false],
  ['Water damage resistant BWP ply', true, false],
  ['A clutter-free bedroom with soft-close drawers', true, false],
  ['Maintenance-free, termite-free, free-standing units', true, false],
  ['Thank you, Dana. Please call us so we can put it right.', true, false],
  ['Our best work yet, better than ever.', true, false],
  ['Plan it this weekend, and we will walk you through every finish.', true, false],
  // Promises pass the gate but go to the owner.
  ['Modular wardrobes from ₹1,200 per sq ft', true, true],
  ['Rs. 999 design consultation', true, true],
  ['Starting at 1,200 rupees per sq ft', true, true],
  ['Full bedroom for 1.5 lakh', true, true],
  ['Get 20% off this Diwali', true, true],
  ['Installed in 30 days with a 10-year warranty', true, true],
  ['Installation in 45 days', true, true],
  ['Delivered in six weeks', true, true],
  ['30-day delivery on all wardrobes', true, true],
  ['10 yr warranty on hardware', true, true],
  ['Lifetime-warranty hardware', true, true],
  ['Book a free design consultation', true, true],
  // Off-brand: fails the gate.
  ['MEGA SALE!! Lowest price wardrobes, book NOW', false, true],
  ['Only 3 slots left this month, hurry', false, true],
  ['Last 2 slots for October', false, false],
  ['Limited-period offer on sliding wardrobes', false, false],
  ['Your old wardrobe is ruining your clothes', false, false],
  ['We are the No. 1 wardrobe studio', false, false],
  ['#1 in Bangalore for wardrobes', false, false],
  ['Better than other studios, at half the effort', false, false],
  ['Better than Acme Interiors', false, false],
];

for (const [text, pass, promise] of CASES) {
  test(`voice: ${text}`, () => {
    const v = checkVoice(text, BANNED);
    assert.equal(v.pass, pass, `pass: ${v.fails.join('; ')}`);
    assert.equal(v.promise, promise, 'promise');
  });
}

test('never-list matches whole phrases regardless of punctuation and spacing', () => {
  assert.ok(checkVoice('Proud to be NO 1 again', ['no.1']).fails.some(f => f.includes('never')));
  assert.ok(checkVoice('the Mega-Sale is here', ['mega sale']).fails.some(f => f.includes('never')));
  assert.equal(checkVoice('A piano 1 corner', ['no.1']).pass, true, 'no match inside another word');
  assert.equal(checkVoice('Hello there', ['', '  ']).pass, true, 'blank entries are ignored');
});

// [message, real lead?], per brand-os/conversation/routing-rules.md (two of four signals).
const LEADS = [
  ['IG DM: "Hi, can someone visit Saturday for a 3BHK bedroom wardrobe? – Priya, 98450-01420"', true],
  ['Lead form: "Possession in December, need wardrobes for 2 bedrooms – Sam, sam@mail.com"', true],
  ['Can I get a quote for a 3 BHK?', true],
  ['Could you visit on 5 May?', true],
  ['No need, maybe later', false],
  ['FB Messenger: "do you also do kitchens?"', false],
  ['Thanks!', false],
];
for (const [text, real] of LEADS) {
  test(`lead: ${text}`, () => {
    const l = leadSignals(text);
    assert.equal(l.real, real, `hits: ${l.hits.join(', ')}`);
  });
}

test('the board uses the shared rules file instead of its own copy', () => {
  const board = readFileSync(new URL('../../board/index.html', import.meta.url), 'utf8');
  assert.match(board, /<script src="\.\.\/api\/public\/team-rules\.js"><\/script>/);
  assert.match(board, /TeamRules\.checkVoice\(/);
  assert.match(board, /TeamRules\.leadSignals\(/);
  assert.doesNotMatch(board, /const (PROMISE|URGENCY|FEAR|MEDICAL) =/, 'no second copy of the voice rules');
});
