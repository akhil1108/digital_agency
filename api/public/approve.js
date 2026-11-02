// Owner approvals page. Talks only to the API that served it. Every string from the API is set with
// textContent (review text, reasons and summaries come from outside and are never parsed as HTML).
(() => {
  'use strict';
  const KEY = 'smat-owner-key';
  const $ = id => document.getElementById(id);
  let key = '', dryRun = true, busy = false, client = null;

  // Storage can be blocked (private mode); signing in still works for the session.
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
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const when = iso => { try { return new Date(iso).toLocaleString(); } catch { return iso; } };
  const STATUS = { pending: ['Waiting', 'warn'], dry_run: ['Approved · dry run', 'ok'], executed: ['Approved · sent', 'ok'], rejected: ['Rejected', ''], failed: ['Failed', 'bad'], running: ['Running', 'warn'] };

  function show(signedIn) {
    $('signIn').hidden = signedIn;
    $('app').hidden = !signedIn;
    $('signOut').hidden = !signedIn;
  }

  async function signIn(candidate, remember) {
    key = candidate;
    const who = await api('/v1/whoami');
    if (who.role !== 'owner') { key = ''; throw new Error("That is the agency's agent key. Approvals need the business owner's key."); }
    client = who.clients[0];
    $('clientName').textContent = client.name;
    $('clientName').hidden = false;
    if (remember !== undefined) store.set(candidate, remember);
    show(true);
    await load();
  }

  const C = () => `/v1/clients/${encodeURIComponent(client.slug)}`;
  const ist = iso => { try { return new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch { return iso; } };
  const CHANNEL = { instagram: 'Instagram', facebook: 'Facebook', threads: 'Threads', whatsapp: 'WhatsApp', youtube: 'YouTube', linkedin: 'LinkedIn', x: 'X', pinterest: 'Pinterest', sharechat: 'ShareChat', moj: 'Moj', 'google-business-profile': 'Google Business Profile', 'website-blog': 'Website / blog', email: 'Email' };

  // Posts from the content calendar: the exact text, where and when, and any promise the voice gate spotted.
  function renderPosts(root, posts, decidable, emptyText) {
    root.replaceChildren();
    if (!posts.length) { root.append(el('p', 'empty', emptyText)); return; }
    for (const p of posts) {
      const card = el('article', 'card');
      const top = el('div', 'top');
      top.append(el('span', 'tag', CHANNEL[p.channel] || p.channel), el('span', 'tag ' + (p.status === 'approved' ? 'ok' : p.status === 'published' ? 'ok' : 'warn'), p.status === 'approved' ? 'Approved' : p.status === 'published' ? 'Posted' : 'Waiting'));
      card.append(top, el('div', 'summary', ist(p.scheduled_for)), el('p', 'text', p.text));
      if (p.media) card.append(el('p', 'meta', `Visual: ${p.media}`));
      if (p.voice?.promise) {
        const ul = el('ul', 'checks');
        ul.append(el('li', 'warn', `Reads like a promise (${(p.voice.promises || []).join(', ')}): check it's true before approving.`));
        card.append(ul);
      }
      if (p.owner_note) card.append(el('p', 'meta', `Your note: “${p.owner_note}”`));
      if (p.url) card.append(el('p', 'meta', `Posted: ${p.url}`));
      if (decidable) {
        const acts = el('div', 'acts');
        const reject = el('button', 'btn danger', 'Not this'), approve = el('button', 'btn primary', 'Approve');
        reject.type = approve.type = 'button';
        reject.onclick = () => decidePost(p, 'reject');
        approve.onclick = () => decidePost(p, 'approve');
        acts.append(reject, approve);
        card.append(acts);
      }
      root.append(card);
    }
  }
  function decidePost(p, verb) {
    if (busy) return;
    const d = $('confirm');
    $('confirmTitle').textContent = verb === 'approve' ? 'Approve this post?' : "Send this post back?";
    $('confirmBody').textContent = verb === 'approve'
      ? `It goes out on ${CHANNEL[p.channel] || p.channel}, ${ist(p.scheduled_for)}, exactly as written. The team posts it; nothing is posted before this.`
      : 'The team will see your note and rewrite it. It comes back to you before anything is posted.';
    $('confirmOk').textContent = verb === 'approve' ? 'Approve' : 'Send back';
    $('confirmNote').value = '';
    d.onclose = async () => {
      if (d.returnValue !== 'ok') return;
      busy = true;
      try {
        const note = $('confirmNote').value.trim();
        await api(`${C()}/posts/${encodeURIComponent(p.id)}/${verb}`, { method: 'POST', body: JSON.stringify(note ? { note } : {}) });
      } catch (e) {
        if (e.status === 401) return signOut('Your key was not accepted. Sign in again.');
        $('loadError').textContent = e.message;
      } finally { busy = false; }
      load();
    };
    d.returnValue = '';
    d.showModal();
  }

  // ---------- Home: tiles, this week, ads, reviews ----------
  const money = (n, cur) => { try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur || 'INR', maximumFractionDigits: 0 }).format(n); } catch { return `${cur || ''} ${Math.round(n)}`; } };
  const stars = n => '★'.repeat(n || 0) + '☆'.repeat(5 - (n || 0));
  const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  const tile = (k, v, s, warn) => { const t = el('div', 'tile'); t.append(el('div', 'k', k), el('div', 'v' + (warn ? ' warn' : ''), v), el('div', 's', s)); return t; };
  const POST_LABEL = { awaiting_owner: ['Waiting for you', 'warn'], approved: ['Approved', 'ok'], published: ['Posted', 'ok'], rejected: ['Sent back', ''] };

  function renderHome(h) {
    const waiting = h.waiting.posts + h.waiting.changes, a = h.ads, r = h.reviews;
    $('tiles').replaceChildren(
      tile('Waiting for you', String(waiting), waiting ? `${n(h.waiting.posts, 'post', 'posts')} · ${n(h.waiting.changes, 'change', 'changes')}` : 'All caught up', waiting > 0),
      tile('Posts this week', String(h.posts.total), `${h.posts.published} posted · ${h.posts.approved} approved`),
      !a.connected ? tile('Meta ads', '–', 'Not connected') : a.error ? tile('Meta ads', '!', "Couldn't load", true)
        : tile('Meta ads this month', money(a.spend, a.currency), a.cap ? `${Math.round(a.pct * 100)}% of ${money(a.cap, a.currency)}` : 'No cap set', a.cap && a.pct * 100 >= a.holdPct),
      !r.connected ? tile('Google reviews', '–', 'Not connected') : r.error ? tile('Google reviews', '!', "Couldn't load", true)
        : tile('Google rating', r.average ? `${r.average.toFixed(1)} ★` : '–', r.unanswered_low ? `${n(r.unanswered_low, 'low review', 'low reviews')} without a reply` : n(r.count, 'recent review', 'recent reviews'), r.unanswered_low > 0));

    // This week's posts, in order.
    const week = $('week');
    week.replaceChildren();
    if (!h.posts.list.length) week.append(el('p', 'empty', 'Nothing planned for this week yet.'));
    else {
      const list = el('div', 'row-list');
      for (const p of h.posts.list) {
        const row = el('div', 'r'), what = el('div', 'what'), [label, cls] = POST_LABEL[p.status] || [p.status, ''];
        what.append(el('small', '', CHANNEL[p.channel] || p.channel), document.createTextNode(p.text.length > 160 ? p.text.slice(0, 157) + '…' : p.text));
        row.append(el('div', 'when', ist(p.scheduled_for)), what, el('span', `tag ${cls}`, label));
        list.append(row);
      }
      week.append(list);
    }

    // Ads this month against the cap.
    const ads = $('ads');
    ads.replaceChildren();
    if (!a.connected) ads.append(el('p', 'empty', 'Meta ads are not connected for your business yet. Ask the team.'));
    else if (a.error) ads.append(el('p', 'error', `Couldn't load Meta: ${a.error}`));
    else {
      const card = el('div', 'card');
      card.append(el('div', 'summary', `${money(a.spend, a.currency)} spent this month`));
      if (a.cap) {
        const m = el('div', 'meter'), fill = el('i', a.pct * 100 >= 100 ? 'bad' : a.pct * 100 >= a.holdPct ? 'warn' : ''), line = el('b');
        fill.style.width = `${Math.min(100, a.pct * 100)}%`;
        line.style.left = `${a.holdPct}%`;
        line.title = `New spend waits for you from ${a.holdPct}%`;
        m.append(fill, line);
        card.append(m, el('p', 'meta', `${Math.round(a.pct * 100)}% of your ${money(a.cap, a.currency)} monthly cap. From ${a.holdPct}%, every new spend waits for you.`));
      } else card.append(el('p', 'meta', 'No monthly cap is set, so every spend change waits for you.'));
      const dl = el('dl', 'facts');
      for (const [k, v] of [['Leads', String(a.leads)], ['Cost per lead', a.cpl ? money(a.cpl, a.currency) : '–'], ['Active campaigns', String(a.active)]]) dl.append(el('dt', '', k), el('dd', '', v));
      card.append(dl);
      ads.append(card);
    }

    // Latest reviews; a low one without a reply is flagged.
    const rv = $('reviews');
    rv.replaceChildren();
    if (!r.connected) rv.append(el('p', 'empty', 'Google Business Profile is not connected for your business yet. Ask the team.'));
    else if (r.error) rv.append(el('p', 'error', `Couldn't load reviews: ${r.error}`));
    else if (!r.latest.length) rv.append(el('p', 'empty', 'No reviews yet.'));
    else for (const x of r.latest) {
      const card = el('article', 'card review'), top = el('div', 'top');
      top.append(el('span', 'stars', stars(x.stars)), x.replied ? el('span', 'tag ok', 'Replied') : el('span', `tag ${x.stars <= 3 ? 'warn' : ''}`, 'No reply yet'));
      card.append(top, el('div', 'who', `${x.reviewer}${x.created ? ' · ' + ist(x.created) : ''}`));
      if (x.comment) card.append(el('p', 'text', x.comment));
      rv.append(card);
    }
  }

  async function load() {
    $('loadError').textContent = '';
    try {
      const [health, all, waiting, home] = await Promise.all([
        fetch('/health').then(r => r.json()), api(`${C()}/actions`), api(`${C()}/posts?status=awaiting_owner`), api(`${C()}/home`),
      ]);
      renderPosts($('posts'), waiting.posts, true, 'No posts waiting.');
      $('postCount').textContent = waiting.posts.length || '';
      renderHome(home);
      dryRun = health.dryRun;
      $('dryBanner').hidden = !dryRun;
      const mode = $('mode');
      mode.hidden = false;
      mode.textContent = dryRun ? 'dry run' : 'live';
      mode.className = 'pill ' + (dryRun ? 'dry' : 'live');
      const pending = all.actions.filter(a => a.status === 'pending');
      $('pendingCount').textContent = (pending.length + waiting.posts.length) || '';
      render($('pending'), pending, true, 'No changes waiting.');
      render($('recent'), all.actions.filter(a => a.status !== 'pending').slice(0, 15), false, 'No decisions yet.');
    } catch (e) {
      if (e.status === 401) return signOut('Your key was not accepted. Sign in again.');
      $('loadError').textContent = `Couldn't load actions: ${e.message}`;
    }
  }

  function render(root, actions, decidable, emptyText) {
    root.replaceChildren();
    if (!actions.length) { root.append(el('p', 'empty', emptyText)); return; }
    for (const a of actions) {
      const card = el('article', 'card');
      const top = el('div', 'top');
      const [label, cls] = STATUS[a.status] || [a.status, ''];
      top.append(el('span', `tag ${a.platform}`, a.platform === 'gbp' ? 'Google Business Profile' : 'Meta Ads'), el('span', `tag ${cls}`, label));
      card.append(top, el('div', 'summary', a.summary), el('p', 'reason', a.reason));
      const text = a.params?.comment || a.params?.summary;
      if (text) card.append(el('p', 'text', text));
      if (a.params?.url) card.append(el('p', 'meta', `Link: ${a.params.url}`));
      if (a.checks?.length) {
        const ul = el('ul', 'checks');
        a.checks.forEach(c => ul.append(el('li', c.level, c.message)));
        card.append(ul);
      }
      if (a.error) card.append(el('p', 'error', a.error));
      const last = a.history[a.history.length - 1];
      card.append(el('div', 'meta', `${a.type}${a.target ? ' · ' + a.target : ''} · ${last.event} ${when(last.at)}${last.note ? ' · “' + last.note + '”' : ''}`));
      if (decidable) {
        const acts = el('div', 'acts');
        const reject = el('button', 'btn danger', 'Reject'), approve = el('button', 'btn primary', 'Approve');
        reject.type = approve.type = 'button';
        reject.onclick = () => decide(a, 'reject');
        approve.onclick = () => decide(a, 'approve');
        acts.append(reject, approve);
        card.append(acts);
      }
      root.append(card);
    }
  }

  // Confirm in a dialog, with the consequence spelled out, before anything is sent.
  function decide(a, verb) {
    if (busy) return;
    const d = $('confirm');
    $('confirmTitle').textContent = verb === 'approve' ? 'Approve this change?' : 'Reject this change?';
    $('confirmBody').textContent = verb === 'reject' ? `${a.summary}. Nothing will be sent.`
      : dryRun ? `${a.summary}. Dry run is on, so this is recorded and nothing is sent.`
      : `${a.summary}. This changes your live ${a.platform === 'gbp' ? 'Google Business Profile' : 'Meta account'} right away.`;
    $('confirmOk').textContent = verb === 'approve' ? 'Approve' : 'Reject';
    $('confirmNote').value = '';
    d.onclose = async () => {
      if (d.returnValue !== 'ok') return;
      busy = true;
      try {
        const note = $('confirmNote').value.trim();
        const done = await api(`/v1/clients/${encodeURIComponent(client.slug)}/actions/${encodeURIComponent(a.id)}/${verb}`, { method: 'POST', body: JSON.stringify(note ? { note } : {}) });
        if (done.status === 'failed') $('loadError').textContent = `The platform refused it: ${done.error}`;
      } catch (e) {
        if (e.status === 401) return signOut('Your key was not accepted. Sign in again.');
        $('loadError').textContent = e.message;
      } finally { busy = false; }
      load();
    };
    d.returnValue = '';
    d.showModal();
  }

  function signOut(message) {
    key = ''; client = null;
    $('clientName').hidden = true;
    store.clear();
    show(false);
    $('mode').hidden = true;
    $('keyError').textContent = message || '';
  }

  $('keyForm').addEventListener('submit', async e => {
    e.preventDefault();
    $('keyError').textContent = '';
    try { await signIn($('key').value.trim(), $('remember').checked); $('key').value = ''; }
    catch (err) { key = ''; $('keyError').textContent = err.status === 401 ? 'That key was not accepted.' : err.message; }
  });
  $('signOut').addEventListener('click', () => signOut());
  $('refresh').addEventListener('click', load);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && key) load(); });

  const saved = store.get();
  if (saved) signIn(saved).catch(() => signOut('Sign in again.'));
  else show(false);
})();
