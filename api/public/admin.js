// Agency console. Signs in with the agent key and talks only to the API that served it. Every string from the
// API (business names, answers, reasons) is set with textContent; nothing is parsed as HTML.
(() => {
  'use strict';
  const KEY = 'smat-agent-key';
  const $ = id => document.getElementById(id);
  let key = '', tab = 'clients', dryRun = true, newUrl = '';

  const store = {
    get() { try { return sessionStorage.getItem(KEY) || localStorage.getItem(KEY) || ''; } catch { return ''; } },
    set(v, remember) { try { (remember ? localStorage : sessionStorage).setItem(KEY, v); } catch {} },
    clear() { try { sessionStorage.removeItem(KEY); localStorage.removeItem(KEY); } catch {} },
  };
  async function api(path, opts = {}) {
    const res = await fetch(path, { ...opts, headers: { Authorization: `Bearer ${key}`, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(body.error || `HTTP ${res.status}`), { status: res.status });
    return body;
  }
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...kids.filter(k => k !== null && k !== undefined && k !== false).map(k => typeof k === 'string' ? document.createTextNode(k) : k));
    return n;
  };
  const link = (url, text) => /^https?:\/\//i.test(url || '') ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: text || url }) : document.createTextNode(text || url || '');
  const day = iso => { try { return new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return iso || ''; } };
  const ago = iso => {
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    return m < 60 ? `${Math.max(m, 1)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };
  const tag = (text, cls = '') => el('span', { class: `tag ${cls}`, text });
  const fail = e => {
    if (e.status === 401) return signOut('Your key was not accepted. Sign in again.');
    $('loadError').textContent = e.message;
  };
  async function copy(text, btn) {
    try { await navigator.clipboard.writeText(text); const t = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = t; }, 1500); }
    catch { btn.textContent = 'Select and copy it'; }
  }

  // ---------- Sign in ----------
  function show(signedIn) {
    $('signIn').hidden = signedIn;
    $('tabs').hidden = !signedIn;
    $('signOut').hidden = !signedIn;
    $('mode').hidden = !signedIn;
    document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = !signedIn || p.dataset.panel !== tab; });
  }
  async function signIn(candidate, remember) {
    key = candidate;
    const who = await api('/v1/whoami');
    if (who.role !== 'agent') { key = ''; throw new Error("That is a business owner's key. Owners use /approve; this console needs the agency's agent key."); }
    const health = await fetch('/health').then(r => r.json()).catch(() => ({}));
    dryRun = health.dryRun !== false;
    $('mode').textContent = dryRun ? 'dry run' : 'live';
    $('mode').className = 'pill ' + (dryRun ? 'dry' : 'live');
    if (remember !== undefined) store.set(candidate, remember);
    show(true);
    await load();
  }
  function signOut(message) {
    key = ''; store.clear(); show(false);
    $('keyError').textContent = message || '';
  }

  // ---------- Clients ----------
  async function loadClients() {
    const { clients } = await api('/v1/clients');
    $('clientCount').textContent = clients.length || '';
    const root = $('clients');
    if (!clients.length) {
      root.replaceChildren(el('p', { class: 'empty' }, 'No clients yet. Create an onboarding link on the Onboarding tab, import what they send, then run ', el('code', { text: 'node scripts/build-clients.mjs' }), ' and redeploy.'));
      return;
    }
    const cards = await Promise.all(clients.map(async c => {
      let actions = [];
      try { actions = (await api(`/v1/clients/${encodeURIComponent(c.slug)}/actions`)).actions; } catch (e) { if (e.status === 401) throw e; }
      const pending = actions.filter(a => a.status === 'pending');
      const month = actions.filter(a => a.status !== 'pending' && Date.now() - new Date(a.history.at(-1).at) < 30 * 864e5);
      const list = el('ul', { class: 'list' });
      for (const a of pending.slice(0, 4)) list.append(el('li', {}, a.summary, el('small', { text: `${a.platform === 'gbp' ? 'Google Business Profile' : 'Meta Ads'} · proposed ${ago(a.created_at)}` })));
      if (pending.length > 4) list.append(el('li', { class: 'empty', text: `and ${pending.length - 4} more` }));
      return el('article', { class: 'card' },
        el('h3', { text: c.name }),
        el('div', { class: 'meta', text: c.slug }),
        el('div', { class: 'top', style: undefined },
          tag(c.platforms.meta ? 'Meta connected' : 'Meta not connected', c.platforms.meta ? 'ok' : 'mute'),
          tag(c.platforms.gbp ? 'GBP connected' : 'GBP not connected', c.platforms.gbp ? 'ok' : 'mute')),
        el('div', { class: 'stat' },
          el('div', {}, el('b', { class: pending.length ? 'warn' : '', text: String(pending.length) }), 'waiting for the owner'),
          el('div', {}, el('b', { text: String(month.length) }), 'decided in 30 days')),
        pending.length ? list : el('p', { class: 'empty', text: 'Nothing waiting.' }),
        el('div', { class: 'foot meta', text: 'Proposals: node scripts/team-api.mjs --client ' + c.slug + ' actions' }));
    }));
    root.replaceChildren(el('div', { class: 'grid' }, ...cards));
  }

  // ---------- Onboarding ----------
  const STATUS = { open: ['Not sent yet', 'warn'], submitted: ['Sent: ready to import', 'ok'], imported: ['Imported', ''], revoked: ['Revoked', 'mute'] };
  async function loadInvites() {
    const { onboarding } = await api('/v1/onboarding');
    const ready = onboarding.filter(o => o.status === 'submitted').length;
    $('newCount').textContent = ready || '';
    const root = $('invites');
    if (!onboarding.length) { root.replaceChildren(el('p', { class: 'empty', text: 'No onboarding links yet.' })); return; }
    const now = Date.now();
    const rows = onboarding.map(o => {
      const expired = o.status === 'open' && new Date(o.expires_at) <= now;
      const [label, cls] = expired ? ['Expired', 'mute'] : STATUS[o.status] || [o.status, ''];
      const acts = el('td', {});
      if (o.status === 'submitted' || o.status === 'imported' || o.saved_at) acts.append(el('button', { class: 'btn small', type: 'button', text: 'View', onclick: () => view(o.id) }));
      if (o.status === 'open' || o.status === 'submitted') acts.append(el('button', { class: 'btn small danger', type: 'button', text: 'Revoke', onclick: () => revoke(o) }));
      return el('tr', {},
        el('td', {}, el('b', { text: o.name || o.label || '(no name yet)' }), o.name && o.label && o.name !== o.label ? el('div', { class: 'meta', text: o.label }) : null),
        el('td', {}, tag(label, cls)),
        el('td', { class: 'mono', text: day(o.created_at) }),
        el('td', { class: 'mono', text: o.status === 'open' ? day(o.expires_at) : '–' }),
        el('td', { class: 'mono', text: o.submitted_at ? day(o.submitted_at) : o.saved_at ? `draft ${ago(o.saved_at)}` : '–' }),
        acts);
    });
    root.replaceChildren(el('div', { class: 'table-wrap' }, el('table', {},
      el('thead', {}, el('tr', {}, ...['Business', 'Status', 'Created', 'Expires', 'Sent', ''].map(h => el('th', { text: h })))),
      el('tbody', {}, ...rows))));
  }

  $('inviteForm').addEventListener('submit', async e => {
    e.preventDefault();
    $('loadError').textContent = '';
    try {
      const label = $('inviteLabel').value.trim(), days = parseInt($('inviteDays').value, 10);
      const r = await api('/v1/onboarding/invites', { method: 'POST', body: JSON.stringify({ ...(label ? { label } : {}), ...(days ? { days } : {}) }) });
      newUrl = r.url;
      $('linkText').textContent = r.url;
      $('waLink').href = 'https://wa.me/?text=' + encodeURIComponent(`Please fill in this form so we can set up your social media and ads (it works until ${day(r.expires_at)}): ${r.url}`);
      $('newLink').hidden = false;
      $('inviteLabel').value = '';
      loadInvites().catch(fail);
    } catch (err) { fail(err); }
  });
  $('copyLink').addEventListener('click', e => copy(newUrl, e.currentTarget));

  // One submission: what the profile will say, with the ways to bring it in.
  async function view(id) {
    try {
      const o = await api(`/v1/onboarding/${encodeURIComponent(id)}`);
      const p = o.profile, a = o.answers || {};
      $('detailTitle').textContent = p?.name || a.name || o.label || 'Onboarding';
      const body = $('detailBody');
      body.replaceChildren();
      if (!p) {
        body.append(el('p', { class: 'sub', text: `Not sent yet. Last saved ${o.saved_at ? ago(o.saved_at) : 'never'}; ${Object.keys(a).length} questions started. You'll be able to import it once they press send.` }));
      } else {
        const list = (xs, f) => xs?.length ? el('div', {}, ...xs.map(x => el('div', {}, ...f(x)))) : document.createTextNode('–');
        const rows = [
          ['Slug', p.slug], ['What they do', p.description], ['Website', p.website ? link(p.website) : '–'],
          ['Industry', [p.industry?.summary, (p.industry?.packs || []).join(', ')].filter(Boolean).join(' · ')],
          ['Where', (p.market?.regions || []).join(', ') || '–'], ['Languages', (p.market?.languages || []).join(', ') || '–'],
          ['Products', list(p.products, x => [el('b', { text: x.name }), x.category ? ` · ${x.category} ` : ' ', x.url ? link(x.url, 'link') : null])],
          ['Competitors', list(p.competitors, x => [el('b', { text: x.name }), ' ', x.website ? link(x.website, 'site') : null, ...Object.entries(x.social || {}).map(([k, u]) => [' · ', link(u, k)]).flat(), x.notes ? ` · ${x.notes}` : ''])],
          ['Customers', list(p.audiences, x => [el('b', { text: x.name }), x.description ? ` · ${x.description}` : ''])],
          ['Channels', (p.channels || []).join(', ')],
          ['Voice', (p.voice?.words || []).join(', ') || '–'], ['Never say', (p.voice?.never || []).join(', ') || '–'],
          ['Promises', [p.promises?.discounts && `Discounts: ${p.promises.discounts}`, p.promises?.allowed, p.promises?.sensitive].filter(Boolean).join(' · ') || '–'],
          ['Meta cap (₹/month)', p.budget?.meta?.monthlyCap ?? 'not set: every spend change waits'],
          ['Google cap (₹/month)', p.budget?.google?.monthlyCap ?? 'not set: every spend change waits'],
          ['Contact', [p.contact?.name, p.contact?.email, p.contact?.phone].filter(Boolean).join(' · ')],
          ...Object.entries(p.extra || {}).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)]),
        ];
        body.append(el('dl', {}, ...rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', {}, typeof v === 'string' || typeof v === 'number' ? String(v) : v)])));
        const cmd = `node scripts/team-api.mjs import ${o.id}\n/onboard --client ${p.slug}`;
        const dl = el('a', { class: 'btn small', text: 'Download profile.json', download: 'profile.json', href: URL.createObjectURL(new Blob([JSON.stringify(p, null, 2) + '\n'], { type: 'application/json' })) });
        body.append(
          el('h3', { class: 'section', text: o.status === 'imported' ? 'Imported' : 'Bring it in' }),
          el('p', { class: 'sub', text: o.status === 'imported' ? 'Already imported. The form is read-only for them now.' : 'Run these in the repo (the import writes clients/<slug>/profile.json and marks it imported), or download the profile and put it there yourself.' }),
          el('pre', { class: 'cmd', text: cmd }),
          el('div', { class: 'acts left' }, el('button', { class: 'btn small', type: 'button', text: 'Copy commands', onclick: e => copy(cmd, e.currentTarget) }), dl));
      }
      $('detail').showModal();
    } catch (e) { fail(e); }
  }

  function revoke(o) {
    const d = $('confirm');
    $('confirmTitle').textContent = 'Revoke this link?';
    $('confirmBody').textContent = `${o.name || o.label || 'This business'} won't be able to open the form any more${o.status === 'submitted' ? ', and what they sent will not be imported' : ''}. You can create a new link later.`;
    d.onclose = async () => {
      if (d.returnValue !== 'ok') return;
      try { await api(`/v1/onboarding/${encodeURIComponent(o.id)}/revoke`, { method: 'POST' }); } catch (e) { fail(e); }
      loadInvites().catch(fail);
    };
    d.returnValue = '';
    d.showModal();
  }

  // ---------- Form preview ----------
  async function loadForm() {
    const { file, form } = await api('/v1/onboarding/form');
    const fields = form.sections.flatMap(s => s.fields);
    $('formSource').replaceChildren(
      'Live: ', el('code', { text: file }), ` (version ${form.version ?? '–'}), ${form.sections.length} sections, ${fields.length} questions. `,
      'To change it, edit ', el('code', { text: 'api/forms/onboarding.json' }), ' (or point ', el('code', { text: 'ONBOARDING_FORM' }), ' at your own file) and redeploy. ',
      el('code', { text: 'api/forms/README.md' }), ' explains every field type.');
    const kind = f => f.type + (f.options ? `: ${f.options.length} options` : '') + (f.type === 'list' ? ` of ${f.fields.map(x => x.label.toLowerCase()).join(', ')}` : '');
    $('formPreview').replaceChildren(
      el('article', { class: 'card' }, el('h3', { text: form.title || '' }), el('p', { class: 'reason', text: form.intro || '' }),
        el('div', { class: 'meta', text: `Header: ${form.brand?.name || '–'} · accent ${form.brand?.accent || 'default'} · button "${form.submitText || 'Send'}"` })),
      ...form.sections.map(s => el('article', { class: 'card' },
        el('h3', { text: s.title }), s.help ? el('p', { class: 'reason', text: s.help }) : null,
        el('div', { class: 'table-wrap' }, el('table', { class: 'fields' },
          el('thead', {}, el('tr', {}, ...['Question', 'Type', 'Required', 'Saved to'].map(h => el('th', { text: h })))),
          el('tbody', {}, ...s.fields.map(f => el('tr', {},
            el('td', { text: f.label }), el('td', { text: kind(f) }), el('td', { text: f.required || f.min ? 'yes' : '' }),
            el('td', { class: 'mono', text: f.path || `extra.${f.id}` })))))))));
  }

  // ---------- Tabs ----------
  async function load() {
    $('loadError').textContent = '';
    try { await (tab === 'clients' ? loadClients() : tab === 'onboarding' ? loadInvites() : loadForm()); }
    catch (e) { fail(e); }
    if (tab !== 'onboarding') api('/v1/onboarding').then(r => { $('newCount').textContent = r.onboarding.filter(o => o.status === 'submitted').length || ''; }).catch(() => {});
  }
  document.querySelectorAll('#tabs button').forEach(b => b.addEventListener('click', () => {
    tab = b.dataset.tab;
    document.querySelectorAll('#tabs button').forEach(x => x.setAttribute('aria-selected', String(x === b)));
    show(true);
    load();
  }));
  document.querySelectorAll('[data-refresh]').forEach(b => b.addEventListener('click', load));
  $('keyForm').addEventListener('submit', async e => {
    e.preventDefault();
    $('keyError').textContent = '';
    try { await signIn($('key').value.trim(), $('remember').checked); $('key').value = ''; }
    catch (err) { key = ''; $('keyError').textContent = err.status === 401 ? 'That key was not accepted.' : err.message; }
  });
  $('signOut').addEventListener('click', () => signOut());
  $('detail').addEventListener('close', () => $('detailBody').querySelectorAll('a[download]').forEach(a => URL.revokeObjectURL(a.href)));

  const saved = store.get();
  if (saved) signIn(saved).catch(() => signOut('Sign in again.'));
  else show(false);
})();
