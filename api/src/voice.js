// Server-side copy of the voice gate in board/index.html and brand-os/brand-brain/tone-rules.md.
// Text actions (review replies, posts) are checked when proposed; failures block approval.

const PROMISE = /(\b(guarantee[ds]?|100%|results in \d+|free|only \d+ (spots|slots|left)|available (today|now)|\d+[- ]?years? warranty|lifetime warranty|(delivered|installed|ready) in \d+|lowest price|cheapest)\b|\d+\s?% off|[₹$]\s?\d|\b(rs\.?|inr)\s?\d)/i;
const URGENCY = /\b(act now|last chance|ends (tonight|today)|before it'?s too late|hurry|don'?t miss|last \d+ (slots?|spots?)|limited (time|period) offer)\b/i;
const FEAR = /\b(aging faster|ruin(ing|s)?|damage|ugly|ashamed|too late|embarrass(ed|ing))\b/i;
const MEDICAL = /\b(cures?|treats? (acne|eczema|rosacea)|clinically proven|heal(s)? )/i;
const ACRONYMS = new Set(['SPF', 'FAQ', 'SEO', 'GBP', 'DM', 'BLR', 'HNI', 'BHK', 'IST', 'INR', 'MDF', 'HDF', 'PVC', 'LED']);

export function checkVoice(text, banned = []) {
  const fails = [];
  const caps = (text.match(/\b[A-Z]{3,}\b/g) || []).filter(w => !ACRONYMS.has(w));
  if (caps.length) fails.push(`ALL CAPS hype (${[...new Set(caps)].slice(0, 3).join(', ')})`);
  if ((text.match(/!/g) || []).length > 1) fails.push('More than one exclamation mark');
  if (URGENCY.test(text)) fails.push('False urgency');
  if (FEAR.test(text)) fails.push('Fear-based hook');
  if (MEDICAL.test(text)) fails.push('Medical claim');
  const hit = banned.map(w => w.toLowerCase()).filter(w => w && text.toLowerCase().includes(w));
  if (hit.length) fails.push(`Owner's "never" list: ${hit.slice(0, 3).join(', ')}`);
  return { pass: fails.length === 0, fails, promise: PROMISE.test(text) };
}
