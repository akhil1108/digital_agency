import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkVoice } from '../src/voice.js';

// [text, passes the voice gate, flagged as a promise]: interiors copy, per brand-os/brand-brain/tone-rules.md.
const CASES = [
  ['Moving into your new 3BHK? Let us plan wardrobes around how you use the room.', true, false],
  ['MEGA SALE!! Lowest price wardrobes, book NOW', false, true],
  ['Only 3 slots left this month, hurry', false, true],
  ['Last 2 slots for October', false, false],
  ['Modular wardrobes from ₹1,200 per sq ft', true, true],
  ['Rs. 999 design consultation', true, true],
  ['Installed in 30 days with a 10-year warranty', true, true],
  ['Get 20% off this Diwali', true, true],
  ['Thank you, Dana. Please call us so we can put it right.', true, false],
  ['Your old wardrobe is ruining your clothes', false, false],
  ['Soft-close MDF shutters with LED profile lights', true, false],
];

for (const [text, pass, promise] of CASES) {
  test(`voice: ${text}`, () => {
    const v = checkVoice(text, ['mega sale']);
    assert.equal(v.pass, pass, v.fails.join('; '));
    assert.equal(v.promise, promise);
  });
}
