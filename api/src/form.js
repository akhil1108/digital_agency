// The onboarding form: a JSON definition (forms/onboarding.json by default, ONBOARDING_FORM to use your own),
// checked at startup, rendered by public/onboard.js, and turned into a client profile on submit.
// Each field's `path` says where its answer goes in clients/<slug>/profile.json; a field without one is kept
// under `extra.<id>`, so a team can add questions without touching code. See forms/README.md.

import { readFileSync } from 'node:fs';
import { CHANNELS } from './channels.js';
import { validateProfile } from './profile.js';

export const DEFAULT_FORM = new URL('../forms/onboarding.json', import.meta.url);
const TYPES = ['text', 'textarea', 'url', 'email', 'number', 'select', 'multiselect', 'tags', 'checkbox', 'list'];
const ID = /^[A-Za-z][A-Za-z0-9_]*$/, PATH = /^[A-Za-z]\w*(\.[A-Za-z]\w*)*$/;
// Without these the profile can never validate, so a form must ask for them.
const REQUIRED_PATHS = ['name', 'description', 'industry.packs', 'products', 'channels'];
const MAX_LEN = { text: 500, textarea: 4000, url: 500, email: 200 };
const TIKTOK = /tiktok\.com/i;

export function loadForm({ file = DEFAULT_FORM, packs }) {
  let def;
  try { def = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Error(`Onboarding form ${file}: ${e.message}`); }
  const problems = checkForm(def);
  if (problems.length) throw new Error(`Onboarding form ${file} has problems:\n  ${problems.join('\n  ')}`);
  return resolveForm(def, packs);
}

// Catches a customised definition's mistakes at startup, with the field named.
export function checkForm(def) {
  const problems = [], paths = new Set();
  if (!def || !Array.isArray(def.sections) || !def.sections.length) return ['needs a non-empty "sections" array'];
  const ids = new Set();
  const field = (f, where, nested) => {
    const at = `${where} → ${f?.id || '(no id)'}`;
    if (!f || !ID.test(f.id || '')) return problems.push(`${at}: "id" must be letters, numbers and _ (starting with a letter)`);
    if (!TYPES.includes(f.type)) problems.push(`${at}: unknown type "${f.type}" (use: ${TYPES.join(', ')})`);
    if (typeof f.label !== 'string' || !f.label.trim()) problems.push(`${at}: needs a "label"`);
    if (f.path !== undefined && !PATH.test(f.path)) problems.push(`${at}: "path" must be dot-separated names, e.g. "voice.words"`);
    if (['select', 'multiselect'].includes(f.type) && !(Array.isArray(f.options) && f.options.length) && !['packs', 'channels'].includes(f.options))
      problems.push(`${at}: needs "options" (a list, or "packs" or "channels")`);
    if (f.pattern !== undefined) try { new RegExp(f.pattern); } catch { problems.push(`${at}: "pattern" is not a valid regular expression`); }
    if (f.type === 'list') {
      if (nested) problems.push(`${at}: a list can't contain another list`);
      if (!Array.isArray(f.fields) || !f.fields.length) problems.push(`${at}: a list needs "fields"`);
      const sub = new Set();
      for (const s of f.fields || []) {
        if (sub.has(s?.id)) problems.push(`${at} → ${s.id}: duplicate id`);
        sub.add(s?.id);
        field(s, at, true);
      }
    }
    if (!nested) {
      if (ids.has(f.id)) problems.push(`${at}: duplicate id (ids are unique across the whole form)`);
      ids.add(f.id);
      const p = f.path || `extra.${f.id}`;
      if ([...paths].some(q => q === p || q.startsWith(p + '.') || p.startsWith(q + '.'))) problems.push(`${at}: path "${p}" overlaps another field's`);
      paths.add(p);
    }
  };
  def.sections.forEach((s, i) => {
    const where = `section ${s?.id || i + 1}`;
    if (!Array.isArray(s?.fields) || !s.fields.length) problems.push(`${where}: needs "fields"`);
    for (const f of s?.fields || []) field(f, where, false);
  });
  for (const p of REQUIRED_PATHS) if (!paths.has(p)) problems.push(`no field writes "${p}", which every profile needs`);
  return problems;
}

// "packs" and "channels" become the live lists; plain strings become { value, label }.
function resolveForm(def, packs) {
  const opts = o => o === 'packs' ? Object.values(packs).map(p => ({ value: p.id, label: p.label, help: p.notes || '' }))
    : o === 'channels' ? CHANNELS.map(c => ({ value: c.id, label: c.label }))
    : o.map(x => typeof x === 'string' ? { value: x, label: x } : x);
  const fix = f => ({ ...f, ...(f.options ? { options: opts(f.options) } : {}), ...(f.fields ? { fields: f.fields.map(fix) } : {}) });
  return { ...def, sections: def.sections.map(s => ({ ...s, fields: s.fields.map(fix) })) };
}

const fieldsOf = form => form.sections.flatMap(s => s.fields);

// One answer, cleaned. Returns [value, error]; value undefined means "not answered".
function clean(f, raw) {
  const empty = raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && !raw.length);
  if (f.type === 'checkbox') return raw === true ? [true] : f.required ? [undefined, 'Please tick this to continue'] : [undefined];
  if (empty) return [undefined, f.required ? 'Required' : null];
  switch (f.type) {
    case 'text': case 'textarea': case 'url': case 'email': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return [undefined, 'Must be text'];
      const v = String(raw).trim(), max = f.maxLength || MAX_LEN[f.type];
      if (!v) return [undefined, f.required ? 'Required' : null];
      if (v.length > max) return [undefined, `At most ${max} characters`];
      if (TIKTOK.test(v)) return [undefined, "TikTok isn't used (it isn't available in India)"];
      if (f.type === 'url') {
        let u; try { u = new URL(v); } catch { return [undefined, 'Must be a full link starting with https://'] }
        if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return [undefined, 'Must be a full link starting with https://'];
      }
      if (f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return [undefined, 'Must be an email address'];
      if (f.pattern && !new RegExp(f.pattern).test(v)) return [undefined, f.patternHelp || 'Not in the expected format'];
      return [v];
    }
    case 'number': {
      const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[,\s₹]/g, ''));
      if (!Number.isFinite(n)) return [undefined, 'Must be a number'];
      if (f.min !== undefined && n < f.min) return [undefined, `At least ${f.min}`];
      if (f.max !== undefined && n > f.max) return [undefined, `At most ${f.max}`];
      return [n];
    }
    case 'select':
      return f.options.some(o => o.value === raw) ? [raw] : [undefined, 'Pick one of the options'];
    case 'multiselect': {
      const v = [...new Set(Array.isArray(raw) ? raw : [raw])];
      const bad = v.filter(x => !f.options.some(o => o.value === x));
      if (bad.length) return [undefined, bad.some(x => /tiktok/i.test(String(x))) ? "TikTok isn't used (it isn't available in India)" : 'Pick from the options'];
      return [v];
    }
    case 'tags': {
      const list = (Array.isArray(raw) ? raw : String(raw).split(',')).map(x => String(x).trim()).filter(Boolean);
      const v = [...new Map(list.map(x => [x.toLowerCase(), x])).values()];
      if (!v.length) return [undefined, f.required ? 'Required' : null];
      if (f.max && v.length > f.max) return [undefined, `At most ${f.max}`];
      if (v.some(x => x.length > 80)) return [undefined, 'Each entry at most 80 characters'];
      if (v.some(x => TIKTOK.test(x))) return [undefined, "TikTok isn't used (it isn't available in India)"];
      return [v];
    }
    default: return [undefined, 'Unsupported'];
  }
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) o = (o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) ? o[k] : (o[k] = {});
  o[keys[keys.length - 1]] = value;
}

export const slugify = name => String(name || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'client';

// Full check of a submission: every field, then the profile it builds, with the same validator the build uses.
// Returns { errors: { "<field id>" | "<list id>.<n>.<sub id>" | "_profile": message }, profile }.
export function submissionToProfile(form, answers, { packIds, now = new Date() }) {
  const errors = {}, today = now.toISOString().slice(0, 10);
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return { errors: { _form: 'Answers must be an object' }, profile: null };
  const profile = {
    slug: '', name: '', status: 'draft', description: '',
    industry: { summary: '', packs: [] }, website: '',
    market: { country: 'IN', currency: 'INR', timezone: 'Asia/Kolkata', languages: [], regions: [] },
    products: [], audiences: [], competitors: [], channels: [],
    voice: { words: [], never: [], terms: [] },
    approvals: { budget: true, edge: true, promise: true, competitor: true, negativeReview: true },
    budget: { currency: 'INR', holdPct: 90, maxIncreasePerDay: null, meta: { monthlyCap: null }, google: { monthlyCap: null } },
    accounts: { meta: { adAccountId: '' }, gbp: { accountId: '', locationId: '' } },
    sources: [], onboarding: { via: 'form', formVersion: form.version ?? null, submittedAt: now.toISOString() }, updatedAt: today,
  };
  for (const f of fieldsOf(form)) {
    const path = f.path || `extra.${f.id}`;
    if (f.type !== 'list') {
      const [v, err] = clean(f, answers[f.id]);
      if (err) errors[f.id] = err;
      else if (v !== undefined) setPath(profile, path, v);
      continue;
    }
    const raw = answers[f.id] === undefined ? [] : answers[f.id];
    if (!Array.isArray(raw)) { errors[f.id] = 'Must be a list'; continue; }
    const items = [];
    raw.forEach((item, i) => {
      if (!item || typeof item !== 'object') return;
      if (f.fields.every(s => clean({ ...s, required: false }, item[s.id])[0] === undefined)) return; // a blank row is skipped
      const out = {};
      for (const s of f.fields) {
        const [v, err] = clean(s, item[s.id]);
        if (err) errors[`${f.id}.${i}.${s.id}`] = err;
        else if (v !== undefined) setPath(out, s.path || s.id, v);
      }
      items.push(out);
    });
    if (f.min && items.length < f.min) errors[f.id] = `Add at least ${f.min}`;
    else if (f.max && items.length > f.max) errors[f.id] = `At most ${f.max}`;
    else setPath(profile, path, items);
  }
  profile.slug = slugify(profile.name);
  if (!Object.keys(errors).length) {
    const problems = validateProfile(profile, { packIds });
    if (problems.length) errors._profile = problems.join('; ');
  }
  return { errors, profile };
}
