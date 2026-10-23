// All configuration comes from the environment (see .env.example). Nothing here is a secret default.

export function loadConfig(env = process.env) {
  const list = v => (v || '').split(',').map(s => s.trim()).filter(Boolean);
  const cfg = {
    port: +env.PORT || 8080,
    host: env.HOST || '0.0.0.0',
    // Two keys: the agent key reads and proposes; only the owner key approves and executes.
    apiKey: env.API_KEY || '',
    ownerKey: env.OWNER_KEY || '',
    // Approved actions are recorded but not sent until this is explicitly "false".
    dryRun: env.DRY_RUN !== 'false',
    dataDir: env.DATA_DIR || './data',
    corsOrigins: list(env.CORS_ORIGINS),
    meta: {
      accessToken: env.META_ACCESS_TOKEN || '',
      adAccountId: (env.META_AD_ACCOUNT_ID || '').replace(/^act_/, ''),
      apiVersion: env.META_API_VERSION || 'v23.0',
    },
    gbp: {
      clientId: env.GOOGLE_CLIENT_ID || '',
      clientSecret: env.GOOGLE_CLIENT_SECRET || '',
      refreshToken: env.GOOGLE_REFRESH_TOKEN || '',
      accountId: (env.GBP_ACCOUNT_ID || '').replace(/^accounts\//, ''),
      locationId: (env.GBP_LOCATION_ID || '').replace(/^locations\//, ''),
    },
    // The owner's "never say" list from owner/brand-voice.md, checked on every text action.
    bannedWords: list(env.BANNED_WORDS),
    // Budget gate for Meta changes, in the ad account's currency (major units).
    metaMonthlyCap: +env.META_MONTHLY_CAP || 0,
    holdPct: +env.HOLD_PCT || 90,
  };
  cfg.meta.enabled = Boolean(cfg.meta.accessToken && cfg.meta.adAccountId);
  cfg.gbp.enabled = Boolean(cfg.gbp.clientId && cfg.gbp.clientSecret && cfg.gbp.refreshToken && cfg.gbp.accountId && cfg.gbp.locationId);
  return cfg;
}

export function checkConfig(cfg) {
  const problems = [];
  if (cfg.apiKey.length < 24) problems.push('API_KEY must be set to a random string of at least 24 characters.');
  if (cfg.ownerKey.length < 24) problems.push('OWNER_KEY must be set to a random string of at least 24 characters.');
  if (cfg.apiKey && cfg.apiKey === cfg.ownerKey) problems.push('API_KEY and OWNER_KEY must differ.');
  return problems;
}
