// Google Business Profile. Auth: OAuth 2.0 refresh token for a Google account that manages the
// location, scope https://www.googleapis.com/auth/business.manage. Reviews and local posts use the
// v4 My Business API; daily metrics use the Business Profile Performance API.

import { requestJson } from '../http.js';

const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const METRICS = ['BUSINESS_IMPRESSIONS_MOBILE_MAPS', 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH', 'BUSINESS_IMPRESSIONS_DESKTOP_MAPS', 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH', 'CALL_CLICKS', 'WEBSITE_CLICKS', 'BUSINESS_DIRECTION_REQUESTS'];

export function createGbpAdapter(cfg, fetchImpl = fetch) {
  const v4 = `https://mybusiness.googleapis.com/v4/accounts/${cfg.accountId}/locations/${cfg.locationId}`;
  let token = null, tokenExpires = 0;

  async function accessToken() {
    if (token && Date.now() < tokenExpires - 60_000) return token;
    const data = await requestJson(fetchImpl, 'gbp', 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      form: { client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: cfg.refreshToken, grant_type: 'refresh_token' },
    });
    token = data.access_token;
    tokenExpires = Date.now() + (data.expires_in || 3600) * 1000;
    return token;
  }
  async function call(url, opts = {}) {
    return requestJson(fetchImpl, 'gbp', url, { ...opts, headers: { Authorization: `Bearer ${await accessToken()}` } });
  }

  return {
    platform: 'gbp',

    async reviews({ max = 200 } = {}) {
      const out = [];
      let pageToken = '';
      do {
        const url = new URL(`${v4}/reviews`);
        url.searchParams.set('pageSize', '50');
        url.searchParams.set('orderBy', 'updateTime desc');
        if (pageToken) url.searchParams.set('pageToken', pageToken);
        const data = await call(url.toString());
        out.push(...(data?.reviews || []));
        pageToken = data?.nextPageToken || '';
      } while (pageToken && out.length < max);
      return out.slice(0, max).map(r => ({
        review_id: r.reviewId,
        reviewer: r.reviewer?.isAnonymous ? 'Anonymous' : r.reviewer?.displayName || 'Customer',
        stars: STARS[r.starRating] || null,
        comment: r.comment || '',
        created: r.createTime,
        updated: r.updateTime,
        reply: r.reviewReply?.comment || null,
      }));
    },

    // Daily totals per metric between two dates (inclusive), as { date, metric: value, ... } rows.
    async dailyMetrics(range) {
      const [fy, fm, fd] = range.from.split('-').map(Number), [ty, tm, td] = range.to.split('-').map(Number);
      const url = new URL(`https://businessprofileperformance.googleapis.com/v1/locations/${cfg.locationId}:fetchMultiDailyMetricsTimeSeries`);
      METRICS.forEach(m => url.searchParams.append('dailyMetrics', m));
      Object.entries({ 'dailyRange.startDate.year': fy, 'dailyRange.startDate.month': fm, 'dailyRange.startDate.day': fd, 'dailyRange.endDate.year': ty, 'dailyRange.endDate.month': tm, 'dailyRange.endDate.day': td })
        .forEach(([k, v]) => url.searchParams.set(k, String(v)));
      const data = await call(url.toString());
      const byDate = {};
      for (const group of data?.multiDailyMetricTimeSeries || []) {
        for (const series of group.dailyMetricTimeSeries || []) {
          for (const dv of series.timeSeries?.datedValues || []) {
            const d = `${dv.date.year}-${String(dv.date.month).padStart(2, '0')}-${String(dv.date.day).padStart(2, '0')}`;
            (byDate[d] ||= { date: d })[series.dailyMetric] = +(dv.value || 0);
          }
        }
      }
      return Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));
    },

    // ---- Write actions: only ever called by the actions module after owner approval. ----
    async replyToReview(reviewId, comment) {
      return call(`${v4}/reviews/${encodeURIComponent(reviewId)}/reply`, { method: 'PUT', body: { comment } });
    },
    async createPost({ summary, url, actionType = 'LEARN_MORE' }) {
      const body = { languageCode: 'en', topicType: 'STANDARD', summary };
      if (url) body.callToAction = { actionType, url };
      return call(`${v4}/localPosts`, { method: 'POST', body });
    },
  };
}
