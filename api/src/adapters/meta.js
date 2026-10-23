// Meta Marketing API (Graph API). Auth: a long-lived system-user access token with ads_read,
// plus ads_management for the write actions. Rows are normalized to the shape board/data/live.js uses:
// ctr as a fraction, money in the account's major currency units.

import { requestJson } from '../http.js';

const LEAD_ACTIONS = ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead'];
const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'HUF', 'TWD', 'COP', 'IDR', 'PYG', 'CRC']);

export function createMetaAdapter(cfg, fetchImpl = fetch) {
  const base = `https://graph.facebook.com/${cfg.apiVersion}`;
  const act = `act_${cfg.adAccountId}`;
  const auth = { Authorization: `Bearer ${cfg.accessToken}` };

  async function get(path, params = {}) {
    const url = new URL(`${base}/${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    const rows = [];
    let next = url.toString();
    // Follow cursor pagination; cap pages so a misbehaving cursor can't loop forever.
    for (let page = 0; next && page < 50; page++) {
      const data = await requestJson(fetchImpl, 'meta', next, { headers: auth });
      if (!Array.isArray(data?.data)) return data;
      rows.push(...data.data);
      next = data.paging?.next || null;
    }
    return rows;
  }
  async function post(path, form) {
    return requestJson(fetchImpl, 'meta', `${base}/${path}`, { method: 'POST', headers: auth, form });
  }

  const num = v => (v === undefined || v === null || v === '' ? 0 : +v);
  const leads = actions => (actions || []).filter(a => LEAD_ACTIONS.includes(a.action_type)).reduce((m, a) => Math.max(m, num(a.value)), 0);

  return {
    platform: 'meta',

    async account() {
      const a = await get(act, { fields: 'id,name,currency,account_status,amount_spent,spend_cap' });
      return { id: cfg.adAccountId, name: a.name, currency: a.currency, status: a.account_status };
    },

    // Month-to-date by campaign, joined with each campaign's status and budget.
    async campaignsMonthToDate(range) {
      const [insights, campaigns] = await Promise.all([
        get(`${act}/insights`, { level: 'campaign', time_range: { since: range.from, until: range.to }, fields: 'campaign_id,campaign_name,spend,impressions,reach,clicks,ctr,actions', limit: '500' }),
        get(`${act}/campaigns`, { fields: 'id,name,effective_status,daily_budget,lifetime_budget', limit: '500' }),
      ]);
      const byId = Object.fromEntries(campaigns.map(c => [c.id, c]));
      return insights.map(r => ({
        campaign_id: r.campaign_id,
        campaign: r.campaign_name,
        campaign_status: byId[r.campaign_id]?.effective_status || 'UNKNOWN',
        spend: num(r.spend), impressions: num(r.impressions), reach: num(r.reach), clicks: num(r.clicks),
        ctr: num(r.ctr) / 100,
        actions_lead: leads(r.actions),
      }));
    },

    async adsDaily(range) {
      const rows = await get(`${act}/insights`, { level: 'ad', time_increment: '1', time_range: { since: range.from, until: range.to }, fields: 'ad_id,ad_name,adset_id,adset_name,spend,impressions,frequency,ctr', limit: '500' });
      return rows.map(r => ({
        date: r.date_start, ad_id: r.ad_id, ad_name: r.ad_name, adset_id: r.adset_id, adset_name: r.adset_name,
        spend: num(r.spend), impressions: num(r.impressions), frequency: num(r.frequency), ctr: num(r.ctr) / 100,
      }));
    },

    // ---- Write actions: only ever called by the actions module after owner approval. ----
    async setStatus(objectId, status) {
      if (!['ACTIVE', 'PAUSED'].includes(status)) throw new Error(`invalid status ${status}`);
      return post(objectId, { status });
    },
    // amount is in major units; Meta takes budgets in the currency's minor units (paise, cents),
    // except zero-decimal currencies, which it takes as-is.
    async setDailyBudget(objectId, amount, currency) {
      const factor = ZERO_DECIMAL.has(currency) ? 1 : 100;
      return post(objectId, { daily_budget: String(Math.round(amount * factor)) });
    },
    async objectStatus(objectId) {
      return get(objectId, { fields: 'id,name,effective_status,daily_budget' });
    },
  };
}
