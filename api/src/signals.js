// Turns board data into signals for the orchestrator. Mirrors deriveRealSignals() in board/index.html
// (the board runs from file:// and can't import modules, so the rules live in both places; keep them in step).
// Each signal can carry `suggested` actions: type + target only. Text (review replies, posts) is written by
// the departments and proposed through POST /v1/actions, where the voice gate checks it.

export function dayRange(from, to) {
  const out = [];
  for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

export function metaSummary(meta) {
  const c = meta.monthToDate.campaigns, sum = k => c.reduce((a, r) => a + (+r[k] || 0), 0);
  const spend = sum('spend'), leads = sum('actions_lead'), clicks = sum('clicks'), impressions = sum('impressions');
  const byDay = Object.fromEntries(dayRange(meta.adsDaily.from, meta.adsDaily.to).map(d => [d, 0]));
  meta.adsDaily.rows.forEach(r => { if (r.date in byDay) byDay[r.date] += +r.spend || 0; });
  return { currency: meta.currency, spend, leads, cpl: leads ? spend / leads : null, ctr: impressions ? clicks / impressions : null, active: c.filter(r => r.campaign_status === 'ACTIVE'), days: Object.entries(byDay) };
}

export function deriveSignals(data, { metaMonthlyCap = 0, holdPct = 90, now = new Date() } = {}) {
  const signals = [], findings = [];
  if (data.meta && !data.meta.error) metaSignals(data, { metaMonthlyCap, holdPct }, signals, findings);
  if (data.gbp && !data.gbp.error) gbpSignals(data.gbp, now, signals, findings);
  return { signals, findings };
}

function metaSignals(data, { metaMonthlyCap, holdPct }, signals, findings) {
  const meta = data.meta, s = metaSummary(meta), cur = s.currency, rows = meta.adsDaily.rows;
  const money = n => `${cur} ${Math.round(n).toLocaleString('en-US')}`;
  const fetchedDay = data.fetchedAt.slice(0, 10), days = s.days.filter(([d]) => d !== fetchedDay);
  const avg = list => list.reduce((a, [, v]) => a + v, 0) / (list.length || 1);

  const last3 = days.slice(-3), before = days.slice(0, -3);
  if (s.active.length && before.length && avg(before) > 0 && avg(last3) < avg(before) * 0.1) signals.push({
    id: 'meta-delivery-stalled', platform: 'meta', dept: 'publishing-social', kind: 'edge', title: 'Meta delivery stalled', score: 94,
    detail: `${s.active.length} active campaigns spent ${money(avg(last3) * last3.length)} in the last ${last3.length} days, against ${money(avg(before))} a day before that`,
    why: 'Edge case: campaigns marked active have nearly stopped delivering. Check billing, account status and ad review in Ads Manager.',
    suggested: [],
  });

  const ph = {};
  rows.forEach(r => { if (/placeholder/i.test(r.ad_name) && r.spend > 0) (ph[r.ad_id || r.ad_name] ||= { ad_id: r.ad_id, ad_name: r.ad_name, adset_name: r.adset_name, spend: 0 }).spend += r.spend; });
  const phAds = Object.values(ph);
  if (phAds.length) signals.push({
    id: 'meta-placeholder-creative', platform: 'meta', dept: 'creative-studio', kind: 'voice', title: 'Placeholder creative is live', score: 88,
    detail: `${phAds.length} ads named "PLACEHOLDER" spent ${money(phAds.reduce((a, b) => a + b.spend, 0))} in ${s.days.length} days: ${phAds.map(a => a.adset_name).join(', ')}`,
    why: 'Voice gate: these ads were never brand-approved and they are already spending. Swap in approved creative or pause them.',
    suggested: phAds.filter(a => a.ad_id).map(a => ({ type: 'meta.pause', target: a.ad_id, label: `Pause ${a.ad_name}` })),
  });

  const cutoff = days.length >= 10 ? days[days.length - 7][0] : null, byAd = {};
  rows.forEach(r => { if (r.date !== fetchedDay) (byAd[r.ad_id || r.ad_name] ||= []).push(r); });
  const agg = list => { const im = list.reduce((a, r) => a + r.impressions, 0); return { im, ctr: im ? list.reduce((a, r) => a + r.ctr * r.impressions, 0) / im : 0, freq: im ? list.reduce((a, r) => a + r.frequency * r.impressions, 0) / im : 0 }; };
  if (cutoff) for (const rs of Object.values(byAd)) {
    const recent = agg(rs.filter(r => r.date >= cutoff)), prior = agg(rs.filter(r => r.date < cutoff)), ad = rs[0];
    if (recent.im >= 500 && prior.ctr > 0 && recent.freq > 3 && recent.ctr <= prior.ctr * 0.7) signals.push({
      id: 'meta-fatigue-' + (ad.ad_id || ad.ad_name), platform: 'meta', dept: 'creative-studio', kind: 'interrupt', interrupt: 'ad-creative-fatigues', title: 'Ad creative fatigues', score: 82,
      detail: `${ad.ad_name}: frequency ${recent.freq.toFixed(1)}, CTR ${(recent.ctr * 100).toFixed(2)}% against ${(prior.ctr * 100).toFixed(2)}% the week before`,
      why: 'Fatigue rule: frequency above 3 and CTR down 30% or more week over week. Creative Studio should rebuild it.',
      suggested: ad.ad_id ? [{ type: 'meta.pause', target: ad.ad_id, label: `Pause ${ad.ad_name}` }] : [],
    });
  }

  if (!metaMonthlyCap) findings.push(`No monthly Meta cap is set in the client's profile, so every spend change waits for the owner (${cur}).`);
  else if (s.spend >= metaMonthlyCap * holdPct / 100) signals.push({
    id: `meta-budget-${metaMonthlyCap}-${data.fetchedAt.slice(0, 7)}`, platform: 'meta', dept: 'publishing-social', kind: 'budget', title: 'Meta budget at the hold line', score: 92,
    detail: `${money(s.spend)} spent this month, ${Math.round(s.spend / metaMonthlyCap * 100)}% of the ${money(metaMonthlyCap)} cap`,
    why: `Budget gate: at ${holdPct}% of the cap, new spend waits for the owner.`,
    suggested: s.active.filter(c => c.campaign_id).map(c => ({ type: 'meta.pause', target: c.campaign_id, label: `Pause ${c.campaign}` })),
  });

  if (s.cpl) meta.monthToDate.campaigns.forEach(c => {
    const leads = +c.actions_lead || 0;
    if (leads >= 3 && c.spend / leads > s.cpl * 1.5) findings.push(`${c.campaign}: ${money(c.spend / leads)} per lead, ${(c.spend / leads / s.cpl).toFixed(1)}x the account's ${money(s.cpl)}.`);
    else if (!leads && c.spend > s.cpl * 2) findings.push(`${c.campaign}: ${money(c.spend)} spent this month with no leads.`);
  });
}

function gbpSignals(gbp, now, signals, findings) {
  const reviews = gbp.reviews || [];
  for (const r of reviews.filter(r => r.stars && r.stars <= 3 && !r.reply)) signals.push({
    id: 'gbp-review-' + r.review_id, platform: 'gbp', dept: 'reviews-reputation', kind: 'interrupt', interrupt: 'one-star-review-lands',
    title: `${r.stars}-star review from ${r.reviewer}`, score: r.stars === 1 ? 95 : 85,
    detail: r.comment ? `"${r.comment.slice(0, 280)}"` : '(no comment)',
    why: 'Negative review: Reviews & Reputation drafts the reply from brand-os/reputation/gbp-response.md, and the owner approves every one.',
    suggested: [{ type: 'gbp.reply_review', target: r.review_id, label: 'Reply (draft needed)' }],
  });
  const dayAgo = now.getTime() - 24 * 3600 * 1000;
  const waiting = reviews.filter(r => r.stars >= 4 && !r.reply && new Date(r.created).getTime() < dayAgo);
  if (waiting.length) findings.push(`${waiting.length} positive review${waiting.length > 1 ? 's have' : ' has'} waited more than a day for a reply.`);
  const rated = reviews.filter(r => r.stars);
  if (rated.length) findings.push(`Average rating ${(rated.reduce((a, r) => a + r.stars, 0) / rated.length).toFixed(2)} across the last ${rated.length} reviews.`);
}
