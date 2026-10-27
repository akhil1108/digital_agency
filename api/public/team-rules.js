// The team's mechanical rules: the voice gate (templates/brand-os/brand-brain/tone-rules.md) and the lead
// check (templates/brand-os/conversation/routing-rules.md). One file for every client and industry:
//
//   const rules = TeamRules.create({ packs, terms, banned, competitors, products });
//   rules.checkVoice(text)   -> { pass, fails, promise, promises }
//   rules.leadSignals(text)  -> { hits, real }
//
// Base rules apply to every business. Industry packs (api/packs/*.json) add sector rules, such as health
// claims for beauty or guaranteed returns for finance. The client's profile adds its own terms, never-say
// list, product names and competitors. A classic script on purpose: the board loads it from file:// with
// <script src>, and the API loads the same file through node:vm (api/src/voice.js).
(function (root) {
  'use strict';

  // Spelled-out numbers count as much as digits: "in six weeks" is the same promise as "in 6 weeks".
  const NUM = '(?:\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|forty-five|fifty|sixty|ninety|a|an)';
  const TIME = '(?:working\\s+)?(?:hours?|days?|weeks?|months?)';
  const YEARS = '(?:yrs?|years?)';

  // Anything that reads like a promise is allowed, but the owner approves it (approval-bar.md).
  const BASE_PROMISE = [
    [/\bguarantee[ds]?\b/i, 'guarantee'],
    [/\b100%/i, '100%'],
    [/(?<![\w-])free(?![\w-])/i, '"free"'],                         // "free consultation", not "sugar-free" or "free-standing"
    [/\bonly \d+ (?:spots|slots|left|pieces|units|seats)\b/i, 'limited stock'],
    [/\bavailable (?:today|now)\b/i, 'availability'],
    [new RegExp(`\\b(?:in|within|under)\\s+${NUM}\\s*${TIME}\\b`, 'i'), 'timeline'],
    [new RegExp(`\\b${NUM}[\\s-]*(?:hour|day|week|month)s?\\s+(?:delivery|installation|install|handover|turnaround|dispatch|shipping)\\b`, 'i'), 'timeline'],
    [new RegExp(`\\b${NUM}[\\s-]*${YEARS}\\.?[\\s-]*(?:\\w+[\\s-]+)?warrant`, 'i'), 'warranty'],
    [/\blifetime[\s-]*warrant/i, 'warranty'],
    [/\bwarrant(?:y|ied)\s+(?:for|of)\s+\S+/i, 'warranty'],
    [/\b(?:lowest|best) price\b|\bcheapest\b/i, 'price claim'],
    [/\d+\s?%\s*(?:off|discount|cashback)\b|\bflat\s+\d+\s?%/i, 'discount'],
    [/[₹$]\s?\d/, 'price'],
    [/\b(?:rs\.?|inr)\s?\d/i, 'price'],
    [/\d[\d,]*(?:\.\d+)?\s*(?:rupees|rs\b|inr\b|\/-)/i, 'price'],
    [/\d[\d,]*(?:\.\d+)?\s*(?:lakhs?|lacs?|crores?)\b/i, 'price'],
  ];

  const BASE_FAIL = [
    [/\b(?:act now|last chance|ends (?:tonight|today)|before it'?s too late|hurry|don'?t miss|last \d+ (?:slots?|spots?|pieces?|seats?)|limited[\s-](?:time|period) offer)\b/i, 'False urgency'],
    [/\b(?:ruin(?:s|ing)? your|damag(?:e|es|ing) your|ashamed|embarrass(?:ed|ing)|ugly|too late)\b/i, 'Fear-based hook'],
    [/(?:#\s?1\b|\bno\.?\s?1\b|\bnumber one\b|\bbest in (?:india|town|the city|the country|bangalore|bengaluru|mumbai|delhi|chennai|hyderabad|pune|kolkata)\b)/i, 'Unprovable superlative (#1, best in the city)'],
    // Case-sensitive on the name so "better than ever" passes while "better than Acme" doesn't.
    [/\b(?:[Bb]etter|[Cc]heaper|[Ff]aster|[Ss]tronger) than (?:other|any|those|the rest|[A-Z][\w&'-]*)|\b[Uu]nlike (?:other|most|those)\b/, 'Comparison with competitors'],
  ];

  // All-caps hype: short words that are always hype, plus long all-caps words that aren't known terms.
  // Short acronyms (GST, UPI, SEO...) pass without listing; a client or industry pack adds long terms.
  const HYPE = new Set(['NOW', 'MEGA', 'SALE', 'FREE', 'BEST', 'HUGE', 'LAST', 'BUY', 'OFF', 'HOT', 'WOW', 'BIG', 'DEAL', 'ONLY', 'WANT', 'BOOK', 'FAST', 'SAVE', 'CALL', 'NEW', 'OMG', 'YES', 'HURRY', 'SHOP', 'GRAB', 'RUSH']);

  const words = s => ` ${String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  const escape = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const compile = list => (list || []).map(r => [new RegExp(r.pattern, r.flags || 'i'), r.reason || r.label || '']);
  const phrases = list => (list || []).map(w => String(w).trim()).filter(w => words(w).trim());

  const MONTHS = '(?:january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)';
  const INTENT = /\b(?:book|booking|price|pricing|cost|rate|quote|available|availability|visit|consultation|demo|appointment|order|buy|purchase|enquiry|inquiry|delivery|possession|move[\s-]?in)\b/i;
  const DATE = new RegExp(`\\b(?:today|tomorrow|tonight|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday|${MONTHS})\\b|\\bmay\\s+\\d|\\d+(?:st|nd|rd|th)?\\s+may\\b|\\b\\d{1,2}\\s?(?:am|pm)\\b`, 'i');
  const CONTACT = /\b\d{5}[\s-]?\d{5}\b|\b\d{3}[\s-]\d{3,4}[\s-]?\d{0,4}\b|[\w.+-]+@[\w-]+\.\w+/;

  function create(config) {
    const cfg = config || {};
    const packs = cfg.packs || [];
    const terms = new Set([...packs.flatMap(p => p.terms || []), ...(cfg.terms || [])].map(t => String(t).toUpperCase()));
    const fail = [...BASE_FAIL, ...packs.flatMap(p => compile(p.fail))];
    const promise = [...BASE_PROMISE, ...packs.flatMap(p => compile(p.promise))];
    const banned = phrases(cfg.banned);
    const competitors = phrases(cfg.competitors);
    // Product names and categories make the "product" lead signal specific to the client.
    // An entry starting with "re:" is a regular expression (e.g. "re:\\d\\s?bhk\\b").
    const productWords = phrases([...(cfg.products || []), ...packs.flatMap(p => p.productWords || [])]);
    const PRODUCT = productWords.length
      ? new RegExp(`(?:${productWords.map(w => w.startsWith('re:') ? w.slice(3) : `\\b${escape(w).replace(/\s+/g, '\\s*')}s?\\b`).join('|')})`, 'i')
      : /\b(?:product|service|catalogue|catalog|size|colour|color|model)\b/i;

    function checkVoice(text) {
      const fails = [];
      const caps = [...new Set((text.match(/\b[A-Z]{3,}\b/g) || []).filter(w => HYPE.has(w) || (w.length >= 5 && !terms.has(w))))];
      if (caps.length) fails.push(`ALL CAPS hype (${caps.slice(0, 3).join(', ')})`);
      if ((text.match(/!/g) || []).length > 1) fails.push('More than one exclamation mark');
      for (const [re, reason] of fail) if (re.test(text)) fails.push(reason);
      const t = words(text);
      const named = competitors.filter(c => t.includes(words(c)));
      if (named.length) fails.push(`Names a competitor (${named.slice(0, 2).join(', ')})`);
      const hit = banned.filter(w => t.includes(words(w)));
      if (hit.length) fails.push(`Owner's "never" list: ${hit.slice(0, 3).join(', ')}`);
      const promises = [...new Set(promise.filter(([re]) => re.test(text)).map(([, label]) => label))];
      return { pass: fails.length === 0, fails: [...new Set(fails)], promise: promises.length > 0, promises };
    }

    // routing-rules.md: a lead is real when at least two of these four are true.
    function leadSignals(text) {
      const hits = [['intent', INTENT], ['date', DATE], ['contact', CONTACT], ['product', PRODUCT]].filter(([, r]) => r.test(text)).map(([n]) => n);
      return { hits, real: hits.length >= 2 };
    }

    return { checkVoice, leadSignals };
  }

  root.TeamRules = { create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
