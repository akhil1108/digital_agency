// Fake Meta Graph API and Google endpoints, shared by the tests and local end-to-end runs.

export function fakePlatforms({ gbpDown = false } = {}) {
  const calls = [];
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const days = Array.from({ length: 14 }, (_, i) => new Date(Date.UTC(2026, 9, 9 + i)).toISOString().slice(0, 10));
  const adRows = days.flatMap((d, i) => {
    const stalled = i >= 10 && i < 13;
    return [
      { date_start: d, ad_id: '111', ad_name: 'Hero_v1', adset_id: 'S1', adset_name: 'Prospecting', spend: stalled ? '1' : '900', impressions: stalled ? '3' : '3000', frequency: '1.3', ctr: '1.5' },
      { date_start: d, ad_id: '222', ad_name: 'AS1_PLACEHOLDER_AddCreative', adset_id: 'S2', adset_name: 'Retargeting', spend: stalled ? '0' : '300', impressions: stalled ? '0' : '800', frequency: '1.1', ctr: '1.2' },
    ];
  });
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url), method = init.method || 'GET';
    calls.push({ method, url: u, body: init.body, headers: init.headers });
    if (u.host === 'graph.facebook.com') {
      if (method === 'POST') return json({ success: true });
      if (u.pathname.endsWith('/act_42')) return json({ id: 'act_42', name: 'Test Account', currency: 'INR', account_status: 1 });
      if (u.pathname.endsWith('/act_42/campaigns')) return json({ data: [{ id: 'C1', name: 'Prospecting', effective_status: 'ACTIVE' }, { id: 'C2', name: 'Retargeting', effective_status: 'ACTIVE' }] });
      if (u.pathname.endsWith('/act_42/insights') && u.searchParams.get('level') === 'campaign') {
        // Two pages, to exercise cursor pagination.
        if (!u.searchParams.get('after')) return json({ data: [{ campaign_id: 'C1', campaign_name: 'Prospecting', spend: '30000', impressions: '60000', reach: '30000', clicks: '600', ctr: '1.0', actions: [{ action_type: 'lead', value: '10' }] }], paging: { next: url + '&after=p2' } });
        return json({ data: [{ campaign_id: 'C2', campaign_name: 'Retargeting', spend: '9000', impressions: '12000', reach: '5000', clicks: '200', ctr: '1.67', actions: [{ action_type: 'onsite_conversion.lead_grouped', value: '30' }] }] });
      }
      if (u.pathname.endsWith('/act_42/insights') && u.searchParams.get('level') === 'ad') return json({ data: adRows });
    }
    if (u.host === 'oauth2.googleapis.com') return gbpDown ? json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400) : json({ access_token: 'g-token', expires_in: 3600 });
    if (u.host === 'mybusiness.googleapis.com') {
      if (method === 'PUT' || method === 'POST') return json({ ok: true });
      return json({ reviews: [
        { reviewId: 'R1', reviewer: { displayName: 'Dana' }, starRating: 'ONE', comment: 'Waited 25 minutes.', createTime: '2026-10-21T10:00:00Z', updateTime: '2026-10-21T10:00:00Z' },
        { reviewId: 'R2', reviewer: { displayName: 'Sam' }, starRating: 'FIVE', comment: 'Lovely.', createTime: '2026-10-19T10:00:00Z', updateTime: '2026-10-19T10:00:00Z' },
        { reviewId: 'R3', reviewer: { isAnonymous: true }, starRating: 'TWO', createTime: '2026-10-18T10:00:00Z', reviewReply: { comment: 'Sorry about that.' } },
      ] });
    }
    if (u.host === 'businessprofileperformance.googleapis.com') return json({ multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: [
      { dailyMetric: 'CALL_CLICKS', timeSeries: { datedValues: [{ date: { year: 2026, month: 10, day: 20 }, value: '4' }] } },
      { dailyMetric: 'WEBSITE_CLICKS', timeSeries: { datedValues: [{ date: { year: 2026, month: 10, day: 20 }, value: '9' }] } },
    ] }] });
    return json({ error: { message: `unexpected ${method} ${u}` } }, 404);
  };
  return { fetchImpl, calls, writes: () => calls.filter(c => c.method !== 'GET' && c.url.host !== 'oauth2.googleapis.com') };
}

