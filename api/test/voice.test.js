import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rulesFor, PACKS } from '../src/voice.js';

// Base rules: apply to every business, whatever its industry.
const base = rulesFor({ banned: ['mega sale', 'no.1', 'unbeatable'] });
const BASE_CASES = [
  // [text, passes the gate, flagged as a promise]
  ['Plan it this weekend and we will walk you through every option.', true, false],
  ['A sugar-free, clutter-free, maintenance-free range', true, false],
  ['Our best work yet, better than ever.', true, false],
  ['Pay with UPI, GST invoice included', true, false],
  ['Thank you, Dana. Please call us so we can put it right.', true, false],
  ['From ₹1,200', true, true],
  ['Rs. 999 starter pack', true, true],
  ['Starting at 1,200 rupees', true, true],
  ['Full set for 1.5 lakh', true, true],
  ['Get 20% off this Diwali', true, true],
  ['Delivered in six weeks', true, true],
  ['Dispatch in 24 hours', true, true],
  ['10 yr warranty on every unit', true, true],
  ['Book a free consultation', true, true],
  ['MEGA SALE!! Lowest price, book NOW', false, true],
  ['Only 3 pieces left, hurry', false, true],
  ['Limited-period offer this week', false, false],
  ['Your old routine is ruining your mornings', false, false],
  ['We are the No. 1 studio', false, false],
  ['#1 in Mumbai', false, false],
  ['Better than other brands', false, false],
];
for (const [text, pass, promise] of BASE_CASES) {
  test(`base: ${text}`, () => {
    const v = base.checkVoice(text);
    assert.equal(v.pass, pass, v.fails.join('; '));
    assert.equal(v.promise, promise, `promises: ${v.promises.join(', ')}`);
  });
}

// Industry packs add sector rules on top of the base.
const PACK_CASES = [
  // [pack, text, passes, promise]
  ['health-beauty-wellness', 'Our serum cures acne in a week', false, true],
  ['health-beauty-wellness', 'No side effects, ever', false, false],
  ['health-beauty-wellness', 'Clinically proven hydration with SPF 50 and AHA', true, true],
  ['health-beauty-wellness', 'A calm, simple routine for busy mornings', true, false],
  ['food-beverage', 'Our juice fights diabetes', false, false],
  ['food-beverage', 'Boosts immunity, naturally', true, true],
  ['food-beverage', 'Order the thali combo tonight', true, false],
  ['finance-insurance', 'Guaranteed returns of 12% p.a.', false, true],
  ['finance-insurance', 'Risk-free investing for everyone', false, false],
  ['finance-insurance', 'Start a SIP in minutes, regulated by SEBI', true, false],
  ['education-coaching', 'Guaranteed placement after the course', false, true],
  ['education-coaching', 'Our students secured AIR 42 in NEET', true, true],
  ['real-estate-home', 'Possession by December, RERA registered', true, true],
  ['real-estate-home', 'Acrylic or HPL shutters on BWP plywood', true, false],
  ['retail-ecommerce', 'Easy returns and cash on delivery', true, true],
  ['automotive', 'Up to 25 kmpl with ADAS', true, true],
  ['travel-hospitality', 'Only 2 rooms left this weekend', true, true],
  ['b2b-services', 'Guaranteed rankings in 30 days', false, true],
  ['b2b-services', 'We grew leads 3x for a D2C brand', true, true],
];
for (const [pack, text, pass, promise] of PACK_CASES) {
  test(`${pack}: ${text}`, () => {
    const v = rulesFor({ packs: [pack] }).checkVoice(text);
    assert.equal(v.pass, pass, v.fails.join('; '));
    assert.equal(v.promise, promise, `promises: ${v.promises.join(', ')}`);
  });
}

test("a pack's rules don't apply to other industries", () => {
  assert.equal(base.checkVoice('No side effects, ever').pass, true);
  assert.equal(rulesFor({ packs: ['finance-insurance'] }).checkVoice('Our serum cures acne').pass, true);
});

test('client profile: competitors, terms and never-list', () => {
  const r = rulesFor({ packs: ['general'], competitors: ['Acme Interiors', 'GlowBar'], terms: ['OAKLINE'], banned: ['no.1'] });
  assert.match(r.checkVoice('Why people leave Acme Interiors for us').fails.join(), /Names a competitor \(Acme Interiors\)/);
  assert.match(r.checkVoice('glowbar who?').fails.join(), /Names a competitor/);
  assert.equal(r.checkVoice('New from OAKLINE: the studio range').pass, true, 'brand term in caps is allowed');
  assert.match(r.checkVoice('Proud to be NO 1 again').fails.join(), /never/);
  assert.equal(r.checkVoice('A piano 1 corner').pass, true, 'whole-phrase match only');
});

test('every pack loads and compiles', () => {
  assert.ok(Object.keys(PACKS).length >= 10);
  for (const id of Object.keys(PACKS)) assert.doesNotThrow(() => rulesFor({ packs: [id] }).checkVoice('hello'), id);
  assert.throws(() => rulesFor({ packs: ['nope'] }), /unknown industry pack/);
});

// Lead check: two of intent, date, contact, product.
const LEADS = [
  // [rules config, message, real]
  [{ packs: ['real-estate-home'] }, 'IG DM: "Can someone visit Saturday for a 3BHK wardrobe? – Priya, 98450-01420"', true],
  [{ packs: ['real-estate-home'] }, 'Can I get a quote for a 3 BHK?', true],
  [{ packs: ['health-beauty-wellness'] }, 'Is a facial available on Friday?', true],
  [{ packs: ['general'], products: ['Nimbu Soda'] }, 'Do you deliver Nimbu Soda to Indiranagar? ravi@mail.com', true],
  [{ packs: ['general'] }, 'Could you visit on 5 May?', true],
  [{ packs: ['general'] }, 'No need, maybe later', false],
  [{ packs: ['general'] }, 'Thanks!', false],
];
for (const [cfg, text, real] of LEADS) {
  test(`lead (${cfg.packs[0]}): ${text}`, () => {
    const l = rulesFor(cfg).leadSignals(text);
    assert.equal(l.real, real, `hits: ${l.hits.join(', ')}`);
  });
}

test('the board uses the shared rules engine instead of its own copy', () => {
  const board = readFileSync(new URL('../../board/index.html', import.meta.url), 'utf8');
  assert.match(board, /<script src="\.\.\/api\/public\/team-rules\.js"><\/script>/);
  assert.match(board, /TeamRules\.create\(/);
  assert.doesNotMatch(board, /const (PROMISE|URGENCY|FEAR|MEDICAL) =/, 'no second copy of the voice rules');
});
