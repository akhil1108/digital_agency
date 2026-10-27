// Loads and validates every client profile in clients/<slug>/profile.json.
// Used by build-clients.mjs, the other scripts and the tests. No dependencies.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PACK_DIR = join(ROOT, 'api', 'packs');

// TikTok is not available in India, so it is never a channel (the user's instruction for this system).
export const CHANNELS = ['instagram', 'facebook', 'threads', 'whatsapp', 'youtube', 'linkedin', 'x', 'pinterest', 'sharechat', 'moj',
  'google-business-profile', 'google-search', 'website-blog', 'email', 'meta-ads', 'google-ads'];

export function packIds() {
  return readdirSync(PACK_DIR).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
}

export function validateProfile(p, slugFromDir) {
  const errors = [];
  const need = (cond, msg) => { if (!cond) errors.push(msg); };
  const url = v => typeof v === 'string' && /^https?:\/\/[^\s]+\.[^\s]+$/.test(v);
  need(p && typeof p === 'object', 'profile must be a JSON object');
  if (errors.length) return errors;
  need(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.slug || ''), 'slug: lowercase letters, numbers and dashes');
  if (slugFromDir) need(p.slug === slugFromDir, `slug "${p.slug}" must match its folder "${slugFromDir}"`);
  need(typeof p.name === 'string' && p.name.trim(), 'name is required');
  need(['draft', 'approved'].includes(p.status), 'status must be "draft" or "approved"');
  need(typeof p.description === 'string' && p.description.trim(), 'description is required');
  const packs = p.industry?.packs || [];
  need(Array.isArray(packs) && packs.length, 'industry.packs: at least one (use "general" if none fits)');
  const known = packIds();
  for (const id of packs) need(known.includes(id), `industry.packs: unknown pack "${id}" (have: ${known.join(', ')})`);
  if (p.website) need(url(p.website), 'website must be a full http(s) URL');
  need(Array.isArray(p.products) && p.products.length, 'products: at least one');
  (p.products || []).forEach((x, i) => {
    need(x && typeof x.name === 'string' && x.name.trim(), `products[${i}].name is required`);
    if (x?.url) need(url(x.url), `products[${i}].url must be a full http(s) URL`);
  });
  (p.competitors || []).forEach((x, i) => {
    need(x && typeof x.name === 'string' && x.name.trim(), `competitors[${i}].name is required`);
    if (x?.website) need(url(x.website), `competitors[${i}].website must be a full http(s) URL`);
    for (const [k, v] of Object.entries(x?.social || {})) {
      need(k !== 'tiktok', `competitors[${i}].social: TikTok is not used (not available in India)`);
      need(url(v), `competitors[${i}].social.${k} must be a full http(s) URL`);
    }
  });
  need(Array.isArray(p.channels) && p.channels.length, 'channels: at least one');
  for (const c of p.channels || []) need(CHANNELS.includes(c), c === 'tiktok' ? 'channels: TikTok is not used (not available in India)' : `channels: unknown "${c}" (use: ${CHANNELS.join(', ')})`);
  if (JSON.stringify(p).toLowerCase().includes('tiktok.com')) errors.push('TikTok links are not used (not available in India)');
  const cap = v => v === null || v === undefined || (typeof v === 'number' && v > 0);
  need(cap(p.budget?.meta?.monthlyCap) && cap(p.budget?.google?.monthlyCap) && cap(p.budget?.maxIncreasePerDay), 'budget caps must be positive numbers or null (null = every spend change waits for the owner)');
  if (p.budget?.holdPct !== undefined) need(p.budget.holdPct >= 50 && p.budget.holdPct <= 100, 'budget.holdPct must be 50–100');
  if (p.accounts?.meta?.adAccountId) need(/^(act_)?\d+$/.test(p.accounts.meta.adAccountId), 'accounts.meta.adAccountId must be numbers (optionally act_...)');
  return errors;
}

// The voice-gate settings the board and the API derive from a profile.
export function rulesConfig(p) {
  const caps = s => String(s).match(/\b[A-Z][A-Z0-9]{2,}\b/g) || [];
  return {
    packs: p.industry.packs,
    terms: [...new Set([...(p.voice?.terms || []), ...caps(p.name), ...p.products.flatMap(x => caps(x.name))])],
    banned: p.voice?.never || [],
    competitors: (p.competitors || []).map(c => c.name),
    products: [...new Set(p.products.flatMap(x => [x.name, x.category].filter(Boolean)))],
  };
}

export function loadClients({ dir = join(ROOT, 'clients') } = {}) {
  if (!existsSync(dir)) return { clients: [], errors: [] };
  const clients = [], errors = [];
  for (const slug of readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort()) {
    const file = join(dir, slug, 'profile.json');
    if (!existsSync(file)) { errors.push(`${slug}: missing profile.json (run /onboard)`); continue; }
    let p;
    try { p = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { errors.push(`${slug}: profile.json is not valid JSON (${e.message})`); continue; }
    const problems = validateProfile(p, slug);
    if (problems.length) { errors.push(...problems.map(m => `${slug}: ${m}`)); continue; }
    clients.push(p);
  }
  return { clients, errors };
}
