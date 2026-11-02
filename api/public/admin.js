// Agency console. Signs in with the agent key and talks only to the API that served it. Every string from the
// API (business names, answers, reasons) is set with textContent; nothing is parsed as HTML.
(() => {
  'use strict';
  const KEY = 'smat-agent-key';
  const $ = id => document.getElementById(id);
  let key = '', tab = 'clients', dryRun = true, newUrl = '', me = null;
  const isAdmin = () => me?.role === 'admin';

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
    if (who.role !== 'agent') { key = ''; throw new Error("That is a business owner's key. Owners use /approve; this console needs your staff key."); }
    me = who.staff;
    $('who').replaceChildren(el('b', { text: me.name }), ` · ${me.role}`);
    $('who').hidden = false;
    // Admin-only parts of the page; the API refuses them for editors either way.
    document.querySelectorAll('[data-admin]').forEach(n => { n.hidden = !isAdmin(); });
    const health = await fetch('/health').then(r => r.json()).catch(() => ({}));
    dryRun = health.dryRun !== false;
    $('mode').textContent = dryRun ? 'dry run' : 'live';
    $('mode').className = 'pill ' + (dryRun ? 'dry' : 'live');
    if (remember !== undefined) store.set(candidate, remember);
    show(true);
    await load();
  }
  function signOut(message) {
    key = ''; me = null; store.clear(); show(false);
    $('who').hidden = true;
    document.querySelectorAll('[data-admin]').forEach(n => { n.hidden = true; });
    $('keyError').textContent = message || '';
  }

  // ---------- Clients ----------
  async function loadClients() {
    const { clients } = await api('/v1/clients');
    $('clientCount').textContent = clients.length || '';
    const root = $('clients');
    if (!clients.length) {
      root.replaceChildren(el('p', { class: 'empty', text: 'No clients yet. Create an onboarding link on the Onboarding tab; when the business sends the form, open it there and activate it.' }));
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
        el('div', { class: 'top' },
          c.live && !c.inRepo ? tag('Live: not in the repo yet', 'warn') : c.live ? tag('Live + repo', 'ok') : tag('From the repo', 'mute'),
          tag(c.platforms.meta ? 'Meta connected' : 'Meta not connected', c.platforms.meta ? 'ok' : 'mute'),
          tag(c.platforms.gbp ? 'GBP connected' : 'GBP not connected', c.platforms.gbp ? 'ok' : 'mute')),
        el('div', { class: 'stat' },
          el('div', {}, el('b', { class: pending.length ? 'warn' : '', text: String(pending.length) }), 'waiting for the owner'),
          el('div', {}, el('b', { text: String(month.length) }), 'decided in 30 days')),
        pending.length ? list : el('p', { class: 'empty', text: 'Nothing waiting.' }),
        el('div', { class: 'foot' },
          c.live && !c.inRepo ? el('p', { class: 'meta', text: 'Bring it into the repo for the research and the Brand OS: node scripts/team-api.mjs sync, then /onboard --client ' + c.slug }) : null,
          c.ownerKey === 'issued'
            ? (isAdmin() ? el('button', { class: 'btn small', type: 'button', text: 'New owner key', onclick: () => rotate(c) }) : el('p', { class: 'meta', text: 'Owner key: issued here (an admin can replace it)' }))
            : el('p', { class: 'meta', text: 'Owner key: set in the server environment' })));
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
      if (isAdmin() && (o.status === 'open' || o.status === 'submitted')) acts.append(el('button', { class: 'btn small danger', type: 'button', text: 'Revoke', onclick: () => revoke(o) }));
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
        if (o.status === 'submitted') body.append(isAdmin() ? activateBlock(o, p) : el('p', { class: 'sub', text: 'An admin can activate this as a client.' }));
        const cmd = `node scripts/team-api.mjs import ${o.id}\n/onboard --client ${p.slug}`;
        const dl = el('a', { class: 'btn small', text: 'Download profile.json', download: 'profile.json', href: URL.createObjectURL(new Blob([JSON.stringify(p, null, 2) + '\n'], { type: 'application/json' })) });
        body.append(
          el('h3', { class: 'section', text: o.status === 'imported' ? (o.client ? 'Activated' : 'Imported') : 'Or bring it into the repo first' }),
          el('p', { class: 'sub', text: o.status === 'imported'
            ? (o.client ? `This is now the client "${o.client}". The form is read-only for them. To work on its Brand OS: node scripts/team-api.mjs sync, then /onboard --client ${o.client}.` : 'Already imported. The form is read-only for them now.')
            : 'Run these in the repo (the import writes clients/<slug>/profile.json and marks it imported; the client goes live on the next deploy), or download the profile and put it there yourself.' }),
          el('pre', { class: 'cmd', text: cmd }),
          el('div', { class: 'acts left' }, el('button', { class: 'btn small', type: 'button', text: 'Copy commands', onclick: e => copy(cmd, e.currentTarget) }), dl));
      }
      $('detail').showModal();
    } catch (e) { fail(e); }
  }

  // ---------- Live clients and owner keys ----------
  function activateBlock(o, p) {
    const slug = el('input', { id: 'activateSlug', value: p.slug, maxlength: '40', spellcheck: 'false', pattern: '[a-z0-9]+(-[a-z0-9]+)*' });
    const err = el('p', { class: 'error', role: 'alert' });
    const go = el('button', { class: 'btn primary', type: 'button', text: 'Activate as a client' });
    const box = el('div', { class: 'activate' },
      el('h3', { class: 'section', text: 'Activate as a client' }),
      el('p', { class: 'sub', text: `${p.name} becomes a client right away: the team can propose changes for it, and its owner gets a key for /approve. No import or redeploy needed.` }),
      el('label', { for: 'activateSlug', text: 'Client ID (lowercase letters, numbers and dashes; used in folder names)' }), slug, err, go);
    go.addEventListener('click', async () => {
      err.textContent = ''; go.disabled = true;
      try {
        const r = await api(`/v1/onboarding/${encodeURIComponent(o.id)}/activate`, { method: 'POST', body: JSON.stringify(slug.value.trim() && slug.value.trim() !== p.slug ? { slug: slug.value.trim() } : {}) });
        box.replaceWith(keyPanel(r, p.contact?.name));
        loadInvites().catch(fail);
      } catch (e) { if (e.status === 401) return fail(e); err.textContent = e.message; }
      finally { go.disabled = false; }
    });
    return box;
  }
  // Shown once: the server keeps only a hash, so a lost key means issuing a new one.
  function keyPanel(r, contact) {
    const share = `Your approvals page for ${r.client.name}: ${r.approve_url}\nWe'll send your owner key separately. Nothing is posted or spent without your OK there.`;
    return el('div', { class: 'keypanel' },
      el('h3', { class: 'section', text: `${r.client.name} is live` }),
      el('p', { class: 'warnline', text: `This is the owner key for ${contact || 'the business owner'}. It is shown once and can't be shown again. Give it to them only, directly: it approves real changes to their accounts. Nobody at the agency, and no agent, should keep a copy.` }),
      el('div', { class: 'linkbox' }, el('code', { text: r.owner_key })),
      el('div', { class: 'acts left' },
        el('button', { class: 'btn small', type: 'button', text: 'Copy key', onclick: e => copy(r.owner_key, e.currentTarget) }),
        el('button', { class: 'btn small', type: 'button', text: 'Copy approvals link', onclick: e => copy(r.approve_url, e.currentTarget) }),
        el('a', { class: 'btn small', target: '_blank', rel: 'noopener noreferrer', href: 'https://wa.me/?text=' + encodeURIComponent(share), text: 'Send approvals link on WhatsApp' })),
      el('p', { class: 'meta', text: 'The WhatsApp message carries the link only, never the key.' }));
  }
  function rotate(c) {
    ask('Issue a new owner key?', `${c.name}'s current key stops working at once. You'll see the new one once, to give to the owner.`, 'Issue new key', async () => {
      try {
        const r = await api(`/v1/clients/${encodeURIComponent(c.slug)}/owner-key`, { method: 'POST' });
        $('detailTitle').textContent = 'New owner key';
        $('detailBody').replaceChildren(keyPanel(r));
        $('detail').showModal();
      } catch (e) { fail(e); }
    });
  }
  function ask(title, body, ok, then) {
    const d = $('confirm');
    $('confirmTitle').textContent = title;
    $('confirmBody').textContent = body;
    $('confirmOk').textContent = ok;
    d.onclose = () => { if (d.returnValue === 'ok') then(); };
    d.returnValue = '';
    d.showModal();
  }

  function revoke(o) {
    const d = $('confirm');
    $('confirmOk').textContent = 'Revoke';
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

  // ---------- Calendar ----------
  // Weeks run Monday to Sunday, India time. Dates are handled as YYYY-MM-DD strings in IST so a browser in
  // another timezone still shows the client's days.
  const IST = 5.5 * 3600e3;
  const istDay = d => new Date(d.getTime() + IST).toISOString().slice(0, 10);
  const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const monday = ymd => { const w = new Date(ymd + 'T00:00:00Z').getUTCDay(); return addDays(ymd, -((w + 6) % 7)); };
  const istTime = iso => new Date(Date.parse(iso) + IST).toISOString().slice(11, 16);
  const POST_STATUS = {
    held: ['Held: rewrite', 'bad'], awaiting_owner: ['Waiting for the owner', 'warn'], approved: ['Approved', 'ok'],
    rejected: ['Sent back by the owner', 'bad'], published: ['Published', 'ok'], cancelled: ['Off the calendar', 'mute'],
  };
  const DEPTS = ['content-engine', 'creative-studio', 'publishing-social', 'search-visibility', 'market-radar', 'reviews-reputation', 'leads-conversations', 'results-roi'];
  let cal = { clients: [], slug: '', week: monday(istDay(new Date())), posts: [] }, editing = null, checkTimer = null;
  const calClient = () => cal.clients.find(c => c.slug === cal.slug);

  async function loadCalendar() {
    // Re-read every time: a client activated on the Onboarding tab shows up here without a reload.
    cal.clients = (await api('/v1/clients')).clients;
    if (!cal.clients.some(c => c.slug === cal.slug)) cal.slug = cal.clients[0]?.slug || '';
    $('calClient').replaceChildren(...cal.clients.map(c => el('option', { value: c.slug, text: c.name, selected: c.slug === cal.slug })));
    if (!cal.slug) { $('week').replaceChildren(el('p', { class: 'empty', text: 'No clients yet: activate one on the Onboarding tab.' })); $('newPost').disabled = true; return; }
    $('newPost').disabled = false;
    const to = addDays(cal.week, 6);
    $('weekLabel').textContent = `${day(cal.week + 'T12:00:00Z')} – ${day(to + 'T12:00:00Z')}`;
    cal.posts = (await api(`/v1/clients/${encodeURIComponent(cal.slug)}/posts?from=${cal.week}&to=${to}`)).posts;
    const counts = {};
    cal.posts.forEach(p => { counts[p.status] = (counts[p.status] || 0) + 1; });
    $('legend').replaceChildren(...Object.entries(POST_STATUS).filter(([s]) => counts[s]).map(([s, [l, c]]) => tag(`${counts[s]} ${l.toLowerCase()}`, c)));
    const today = istDay(new Date());
    $('week').replaceChildren(...Array.from({ length: 7 }, (_, i) => {
      const d = addDays(cal.week, i), mine = cal.posts.filter(p => istDay(new Date(p.scheduled_for)) === d);
      const label = new Date(d + 'T12:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
      return el('div', { class: 'day' + (d === today ? ' today' : '') },
        el('h4', {}, label, mine.length ? el('span', { text: String(mine.length) }) : null),
        ...mine.map(p => el('button', { type: 'button', class: `post s-${p.status}`, title: POST_STATUS[p.status]?.[0], onclick: () => openEditor(p) },
          el('b', { text: `${istTime(p.scheduled_for)} · ${p.channel}` }), el('span', { text: p.text }))),
        el('button', { type: 'button', class: 'add', text: '+ post', onclick: () => openEditor(null, d) }));
    }));
  }
  $('calClient').addEventListener('change', e => { cal.slug = e.target.value; loadCalendar().catch(fail); });
  $('prevWeek').addEventListener('click', () => { cal.week = addDays(cal.week, -7); loadCalendar().catch(fail); });
  $('nextWeek').addEventListener('click', () => { cal.week = addDays(cal.week, 7); loadCalendar().catch(fail); });
  $('thisWeek').addEventListener('click', () => { cal.week = monday(istDay(new Date())); loadCalendar().catch(fail); });
  $('newPost').addEventListener('click', () => openEditor(null, istDay(new Date())));

  function openEditor(p, dayStr) {
    editing = p;
    const c = calClient(), channels = c.channels?.length ? c.channels : ['instagram', 'facebook', 'google-business-profile'];
    const final = p && ['published', 'cancelled'].includes(p.status);
    $('editorTitle').textContent = p ? `${c.name} · post` : `New post for ${c.name}`;
    $('pChannel').replaceChildren(...[...new Set([...channels, ...(p ? [p.channel] : [])])].map(ch => el('option', { value: ch, text: ch })));
    $('pDept').replaceChildren(el('option', { value: '', text: '–' }), ...DEPTS.map(d => el('option', { value: d, text: d })));
    $('pChannel').value = p?.channel || channels[0];
    $('pDate').value = p ? istDay(new Date(p.scheduled_for)) : dayStr;
    $('pTime').value = p ? istTime(p.scheduled_for) : '18:30';
    $('pText').value = p?.text || '';
    $('pDept').value = p?.dept || '';
    $('pProduct').value = p?.product || '';
    $('pMedia').value = p?.media || '';
    $('pNote').value = ''; $('pUrl').value = ''; $('pError').textContent = '';
    const [label, cls] = p ? POST_STATUS[p.status] || [p.status, ''] : ['New', 'mute'];
    $('editorStatus').replaceChildren(...[tag(label, cls), p?.owner_note ? el('span', { class: 'meta', text: `Owner: “${p.owner_note}”` }) : null, p?.url ? link(p.url, 'live post') : null].filter(Boolean));
    $('pHistory').replaceChildren(...(p?.history || []).map(h => el('li', { text: `${day(h.at)} ${new Date(h.at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })} · ${h.event}${h.note ? ` · “${h.note}”` : ''}` })));
    document.querySelectorAll('#postForm input, #postForm select, #postForm textarea').forEach(i => { i.disabled = final; });
    $('pSave').hidden = final;
    $('pSave').textContent = p ? (p.status === 'approved' ? 'Save (asks the owner again)' : 'Save') : 'Save and send to the owner';
    $('pCancel').hidden = !p || final;
    $('pPublished').hidden = !p || p.status !== 'approved';
    $('pubRow').hidden = !p || p.status !== 'approved';
    showVoice(p?.voice || null);
    $('editor').showModal();
  }
  function showVoice(v) {
    const box = $('pVoice');
    if (!v) { box.replaceChildren(); return; }
    const parts = [v.pass ? tag('Sounds like the brand', 'ok') : tag('Held by the voice gate', 'bad')];
    if (v.promise) parts.push(tag(`Reads like a promise: ${(v.promises || []).join(', ')}`, 'warn'));
    if (!v.pass) parts.push(el('ul', {}, ...v.fails.map(f => el('li', { text: f }))));
    box.replaceChildren(...parts);
  }
  // The same gate the server runs on save, as you type.
  $('pText').addEventListener('input', () => {
    clearTimeout(checkTimer);
    const text = $('pText').value.trim();
    if (!text) return showVoice(null);
    checkTimer = setTimeout(async () => {
      try { showVoice((await api(`/v1/clients/${encodeURIComponent(cal.slug)}/check`, { method: 'POST', body: JSON.stringify({ text }) })).voice); } catch {}
    }, 400);
  });
  async function postAction(path, body) {
    $('pError').textContent = '';
    try {
      await api(`/v1/clients/${encodeURIComponent(cal.slug)}/posts${path}`, { method: 'POST', body: JSON.stringify(body) });
      $('editor').close();
      loadCalendar().catch(fail);
    } catch (e) { if (e.status === 401) { $('editor').close(); return fail(e); } $('pError').textContent = e.message; }
  }
  $('postForm').addEventListener('submit', e => {
    e.preventDefault();
    const text = $('pText').value.trim(), date = $('pDate').value, time = $('pTime').value;
    if (!text || !date || !time) { $('pError').textContent = 'Channel, date, time and the post are needed.'; return; }
    const body = { channel: $('pChannel').value, text, scheduled_for: `${date}T${time}:00+05:30` };
    for (const [k, id] of [['dept', 'pDept'], ['product', 'pProduct'], ['media', 'pMedia'], ['note', 'pNote']]) { const v = $(id).value.trim(); if (v) body[k] = v; }
    postAction(editing ? `/${encodeURIComponent(editing.id)}` : '', body);
  });
  $('pCancel').addEventListener('click', () => postAction(`/${encodeURIComponent(editing.id)}/cancel`, $('pNote').value.trim() ? { note: $('pNote').value.trim() } : {}));
  $('pPublished').addEventListener('click', () => {
    const url = $('pUrl').value.trim();
    postAction(`/${encodeURIComponent(editing.id)}/published`, url ? { url } : {});
  });
  $('pClose').addEventListener('click', () => $('editor').close());
  $('editor').addEventListener('close', () => { clearTimeout(checkTimer); editing = null; });

  // ---------- Team and audit log (admins) ----------
  async function loadTeam() {
    const [{ staff }, { clients }] = await Promise.all([api('/v1/staff'), api('/v1/clients')]);
    const sel = $('auditClient'), keep = sel.value;
    sel.replaceChildren(el('option', { value: '', text: 'All activity' }), ...clients.map(c => el('option', { value: c.slug, text: c.name, selected: c.slug === keep })));
    const rows = staff.map(s => {
      const mine = me.type === 'staff' && me.id === s.id, active = s.status === 'active';
      const role = active && !mine
        ? el('select', { 'aria-label': `Role for ${s.name}`, onchange: e => changeRole(s, e.target.value, e.target) }, ...['editor', 'admin'].map(r => el('option', { value: r, text: r, selected: r === s.role })))
        : document.createTextNode(s.role + (mine ? ' (you)' : ''));
      const acts = el('td', {});
      if (active) acts.append(el('button', { class: 'btn small', type: 'button', text: 'New key', onclick: () => newStaffKey(s) }));
      if (active && !mine) acts.append(el('button', { class: 'btn small danger', type: 'button', text: 'Remove', onclick: () => removeStaff(s) }));
      return el('tr', { class: active ? '' : 'removed' },
        el('td', {}, el('b', { text: s.name }), s.email ? el('div', { class: 'meta', text: s.email }) : null),
        el('td', {}, role), el('td', {}, active ? tag('Active', 'ok') : tag('Removed', 'mute')),
        el('td', { class: 'mono', text: s.last_used_at ? ago(s.last_used_at) : 'never' }), acts);
    });
    $('staff').replaceChildren(staff.length ? el('div', { class: 'table-wrap' }, el('table', {},
      el('thead', {}, el('tr', {}, ...['Person', 'Role', 'Status', 'Last used', ''].map(h => el('th', { text: h })))), el('tbody', {}, ...rows)))
      : el('p', { class: 'empty', text: 'Nobody yet. Add yourself as the first admin, sign in with your own key, and stop using the agency key here.' }));
    await loadAudit();
  }
  async function loadAudit() {
    const c = $('auditClient').value;
    const { audit } = await api('/v1/audit' + (c ? `?client=${encodeURIComponent(c)}` : ''));
    $('audit').replaceChildren(audit.length ? el('div', { class: 'table-wrap' }, el('table', {},
      el('thead', {}, el('tr', {}, ...['When', 'Who', 'What', 'Client'].map(h => el('th', { text: h })))),
      el('tbody', {}, ...audit.map(r => el('tr', { class: 'audit-row' },
        el('td', { class: 'mono', text: `${day(r.at)} ${new Date(r.at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })}` }),
        el('td', { text: r.actor?.name || '–' }), el('td', { text: r.detail ? `${r.action}: ${r.detail}` : r.action }), el('td', { class: 'mono', text: r.client || '' }))))))
      : el('p', { class: 'empty', text: 'Nothing yet.' }));
  }
  $('auditClient').addEventListener('change', () => loadAudit().catch(fail));
  // A staff key is shown once, like an owner key.
  function showStaffKey(title, s, k) {
    $('detailTitle').textContent = title;
    $('detailBody').replaceChildren(el('div', { class: 'keypanel' },
      el('p', { class: 'warnline', text: `This is ${s.name}'s key. It is shown once and can't be shown again. Give it to them only, directly; they sign in here with it. If it's lost, issue a new one.` }),
      el('div', { class: 'linkbox' }, el('code', { text: k })),
      el('div', { class: 'acts left' }, el('button', { class: 'btn small', type: 'button', text: 'Copy key', onclick: e => copy(k, e.currentTarget) }))));
    $('detail').showModal();
  }
  $('staffForm').addEventListener('submit', async e => {
    e.preventDefault();
    $('staffError').textContent = '';
    const name = $('sName').value.trim(), email = $('sEmail').value.trim();
    if (!name) { $('staffError').textContent = 'A name is needed.'; return; }
    try {
      const r = await api('/v1/staff', { method: 'POST', body: JSON.stringify({ name, role: $('sRole').value, ...(email ? { email } : {}) }) });
      $('sName').value = ''; $('sEmail').value = '';
      showStaffKey(`${r.staff.name} is added`, r.staff, r.key);
      loadTeam().catch(fail);
    } catch (err) { if (err.status === 401) return fail(err); $('staffError').textContent = err.message; }
  });
  async function changeRole(s, role, select) {
    try { await api(`/v1/staff/${encodeURIComponent(s.id)}`, { method: 'POST', body: JSON.stringify({ role }) }); loadTeam().catch(fail); }
    catch (e) { select.value = s.role; fail(e); }
  }
  function newStaffKey(s) {
    ask(`New key for ${s.name}?`, `Their current key stops working at once. You'll see the new one once, to give to them.`, 'Issue new key', async () => {
      try { const r = await api(`/v1/staff/${encodeURIComponent(s.id)}/key`, { method: 'POST' }); showStaffKey(`New key for ${s.name}`, r.staff, r.key); loadTeam().catch(fail); }
      catch (e) { fail(e); }
    });
  }
  function removeStaff(s) {
    ask(`Remove ${s.name}?`, `Their key stops working at once. Their name stays in the audit log.`, 'Remove', async () => {
      try { await api(`/v1/staff/${encodeURIComponent(s.id)}/remove`, { method: 'POST' }); loadTeam().catch(fail); } catch (e) { fail(e); }
    });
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
    try { await ({ clients: loadClients, calendar: loadCalendar, onboarding: loadInvites, form: loadForm, team: loadTeam }[tab])(); }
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
  $('detail').addEventListener('close', () => {
    $('detailBody').querySelectorAll('a[download]').forEach(a => URL.revokeObjectURL(a.href));
    $('detailBody').replaceChildren(); // an owner key never stays on the page after the dialog closes
    if (tab === 'clients') loadClients().catch(fail);
  });

  const saved = store.get();
  if (saved) signIn(saved).catch(() => signOut('Sign in again.'));
  else show(false);
})();
