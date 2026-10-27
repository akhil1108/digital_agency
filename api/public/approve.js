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

  async function load() {
    $('loadError').textContent = '';
    try {
      const [health, all] = await Promise.all([fetch('/health').then(r => r.json()), api(`/v1/clients/${encodeURIComponent(client.slug)}/actions`)]);
      dryRun = health.dryRun;
      $('dryBanner').hidden = !dryRun;
      const mode = $('mode');
      mode.hidden = false;
      mode.textContent = dryRun ? 'dry run' : 'live';
      mode.className = 'pill ' + (dryRun ? 'dry' : 'live');
      const pending = all.actions.filter(a => a.status === 'pending');
      $('pendingCount').textContent = pending.length || '';
      render($('pending'), pending, true, 'Nothing waiting for you.');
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
