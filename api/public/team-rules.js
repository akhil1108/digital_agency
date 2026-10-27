// The team's mechanical rules, in one place: the voice gate (brand-os/brand-brain/tone-rules.md) and the
// lead check (brand-os/conversation/routing-rules.md). A classic script on purpose: the board loads it from
// file:// with <script src>, and the API loads the same file through node:vm (api/src/voice.js).
// Change the rules here only. The tests in api/test/voice.test.js cover both uses.
(function (root) {
  'use strict';

  // Spelled-out numbers count as much as digits: "in six weeks" is the same promise as "in 6 weeks".
  const NUM = '(?:\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|forty-five|fifty|sixty|ninety|a|an)';
  const TIME = '(?:working\\s+)?(?:hours?|days?|weeks?|months?)';
  const YEARS = '(?:yrs?|years?)';

  // Anything that reads like a promise: allowed, but the owner approves it (owner/approval-bar.md).
  const PROMISE = [
    /\bguarantee[ds]?\b/i,
    /\b100%/i,
    /(?<![\w-])free(?![\w-])/i,                                  // "free consultation", not "clutter-free" or "free-standing"
    /\bonly \d+ (?:spots|slots|left)\b/i,
    /\bavailable (?:today|now)\b/i,
    new RegExp(`\\b(?:in|within|under)\\s+${NUM}\\s*${TIME}\\b`, 'i'),                 // "installed in 45 days", "in six weeks"
    new RegExp(`\\b${NUM}[\\s-]*(?:day|week|month)s?\\s+(?:delivery|installation|install|handover|turnaround)\\b`, 'i'),
    new RegExp(`\\b${NUM}[\\s-]*${YEARS}\\.?[\\s-]*(?:\\w+[\\s-]+)?warrant`, 'i'),     // "10 yr warranty", "10-year replacement warranty"
    /\blifetime[\s-]*warrant/i,
    /\bwarrant(?:y|ied)\s+(?:for|of)\s+\S+/i,
    /\b(?:lowest|best) price\b|\bcheapest\b/i,
    /\d+\s?%\s*(?:off|discount)\b|\bflat\s+\d+\s?%/i,
    /[₹$]\s?\d/,
    /\b(?:rs\.?|inr)\s?\d/i,
    /\d[\d,]*(?:\.\d+)?\s*(?:rupees|rs\b|inr\b|\/-)/i,
    /\d[\d,]*(?:\.\d+)?\s*(?:lakhs?|lacs?|crores?)\b/i,
  ];

  const URGENCY = /\b(?:act now|last chance|ends (?:tonight|today)|before it'?s too late|hurry|don'?t miss|last \d+ (?:slots?|spots?)|limited[\s-](?:time|period) offer)\b/i;
  // "Water damage resistant" is a product fact; "damaging your clothes" is a scare.
  const FEAR = /\b(?:ruin(?:s|ing)? your|damag(?:e|es|ing) your|ashamed|embarrass(?:ed|ing)|ugly|too late)\b/i;
  const SUPERLATIVE = /(?:#\s?1\b|\bno\.?\s?1\b|\bnumber one\b|\bbest in (?:bangalore|bengaluru|town|the city|india)\b)/i;
  // Case-sensitive on the name so "better than ever" passes while "better than Acme" and "better than other studios" don't.
  const COMPARISON = /\b(?:[Bb]etter|[Cc]heaper|[Ff]aster|[Ss]tronger) than (?:other|any|those|the rest|[A-Z][\w&'-]*)|\b[Uu]nlike (?:other|most|those)\b/;

  // All-caps hype: short words that are always hype, plus any long all-caps word that isn't a known term.
  // Short terms the brand uses (HSR, BTM, HPL, BWP, BHK...) pass without listing every one.
  const HYPE = new Set(['NOW', 'MEGA', 'SALE', 'FREE', 'BEST', 'HUGE', 'LAST', 'BUY', 'OFF', 'HOT', 'WOW', 'BIG', 'DEAL', 'ONLY', 'WANT', 'BOOK', 'FAST', 'SAVE', 'CALL', 'NEW', 'OMG', 'YES', 'HURRY']);
  const TERMS = new Set(['UPVC', 'ACRYLIC', 'GLOSS', 'MATTE', 'BENGALURU', 'BANGALORE', 'WHITEFIELD', 'KORAMANGALA', 'INDIRANAGAR', 'JAYANAGAR', 'HEBBAL', 'YELAHANKA']);

  function capsHype(text) {
    return [...new Set((text.match(/\b[A-Z]{3,}\b/g) || []).filter(w => HYPE.has(w) || (w.length >= 5 && !TERMS.has(w))))];
  }

  // Phrase match on word boundaries, ignoring punctuation and spacing: "no.1" catches "No. 1" and "NO 1".
  const words = s => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

  function checkVoice(text, banned) {
    const fails = [];
    const caps = capsHype(text);
    if (caps.length) fails.push(`ALL CAPS hype (${caps.slice(0, 3).join(', ')})`);
    if ((text.match(/!/g) || []).length > 1) fails.push('More than one exclamation mark');
    if (URGENCY.test(text)) fails.push('False urgency');
    if (FEAR.test(text)) fails.push('Fear-based hook');
    if (SUPERLATIVE.test(text)) fails.push('Unprovable superlative (#1, best in Bangalore)');
    if (COMPARISON.test(text)) fails.push('Comparison with competitors');
    const t = words(text);
    const hit = (banned || []).map(w => String(w).trim()).filter(w => w && words(w).trim() && t.includes(words(w)));
    if (hit.length) fails.push(`Owner's "never" list: ${hit.slice(0, 3).join(', ')}`);
    return { pass: fails.length === 0, fails, promise: PROMISE.some(r => r.test(text)) };
  }

  // routing-rules.md: a lead is real when at least two of these four are true.
  const MONTHS = '(?:january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)';
  const LEAD = [
    ['intent', /\b(?:book|booking|price|pricing|cost|quote|available|availability|visit|consultation|possession|move[\s-]?in)\b/i],
    ['date', new RegExp(`\\b(?:today|tomorrow|tonight|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday|${MONTHS})\\b|\\bmay\\s+\\d|\\d+(?:st|nd|rd|th)?\\s+may\\b|\\b\\d{1,2}\\s?(?:am|pm)\\b`, 'i')],
    ['contact', /\b\d{5}[\s-]?\d{5}\b|\b\d{3}[\s-]\d{3,4}[\s-]?\d{0,4}\b|[\w.+-]+@[\w-]+\.\w+/],
    ['room', /\b(?:wardrobes?|bedrooms?|kitchens?|interiors?|living room|\d\s?bhk)\b/i],
  ];
  function leadSignals(text) {
    const hits = LEAD.filter(([, r]) => r.test(text)).map(([name]) => name);
    return { hits, real: hits.length >= 2 };
  }

  root.TeamRules = { checkVoice, leadSignals };
})(typeof globalThis !== 'undefined' ? globalThis : this);
