// Onboarding form. The questions come from the server (forms/onboarding.json, or the agency's own form), so this
// page only knows how to draw field types. The invite token in the link's #fragment is the only credential.
// Every string is set with textContent; nothing from the form or the answers is parsed as HTML.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const token = location.hash.slice(1);
  let form = null, answers = {}, status = 'open', saveTimer = null, saving = false, locked = false;

  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...kids.filter(Boolean));
    return n;
  };
  async function api(body) {
    const res = await fetch('/onboard/api', {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, data });
    return data;
  }
  const notice = msg => { $('notice').textContent = msg; $('notice').hidden = false; };
  const time = iso => {
    try { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { timeStyle: 'short' }) : d.toLocaleDateString([], { dateStyle: 'medium' }); } catch { return iso; }
  };

  // ---------- Field controls. Each writes into `answers` (or a list row) and schedules a save. ----------
  function control(f, key, get, set) {
    const id = 'f-' + key.replace(/\W/g, '-');
    const wrap = el('div', { class: 'field', 'data-key': key });
    const label = f.type === 'checkbox' || f.type === 'multiselect' ? null
      : el('label', { for: id }, document.createTextNode(f.label), f.required ? el('span', { class: 'req', text: '*', 'aria-hidden': 'true' }) : null);
    if (label) wrap.append(label);
    if (f.type === 'multiselect') wrap.append(el('div', { class: 'label' }, document.createTextNode(f.label), f.required ? el('span', { class: 'req', text: '*' }) : null));
    if (f.help) wrap.append(el('p', { class: 'help', text: f.help }));
    const changed = v => { set(v); wrap.classList.remove('invalid'); wrap.querySelector('.error').textContent = ''; queueSave(); };
    const v = get();

    if (f.type === 'textarea') wrap.append(el('textarea', { id, maxlength: f.maxLength, placeholder: f.placeholder, required: f.required, oninput: e => changed(e.target.value) }));
    else if (['text', 'url', 'email', 'number'].includes(f.type)) wrap.append(el('input', {
      id, type: f.type === 'number' ? 'text' : f.type, inputmode: f.type === 'number' ? 'numeric' : undefined, maxlength: f.maxLength,
      placeholder: f.placeholder, required: f.required, autocomplete: f.type === 'email' ? 'email' : 'off', spellcheck: f.type === 'url' ? 'false' : undefined,
      oninput: e => changed(e.target.value),
    }));
    else if (f.type === 'select') wrap.append(el('select', { id, required: f.required, onchange: e => changed(e.target.value || undefined) },
      el('option', { value: '', text: 'Choose…' }), ...f.options.map(o => el('option', { value: o.value, text: o.label }))));
    else if (f.type === 'checkbox') wrap.append(el('label', { class: 'check' },
      el('input', { id, type: 'checkbox', required: f.required, onchange: e => changed(e.target.checked) }),
      el('span', {}, document.createTextNode(f.label), f.required ? el('span', { class: 'req', text: '*' }) : null)));
    else if (f.type === 'multiselect') {
      const box = el('div', { class: 'choices', role: 'group', 'aria-label': f.label });
      for (const o of f.options) box.append(el('label', { class: 'choice', title: o.help || undefined },
        el('input', { type: 'checkbox', value: o.value, onchange: () => changed([...box.querySelectorAll('input:checked')].map(i => i.value)) }),
        document.createTextNode(o.label)));
      wrap.append(box);
    } else if (f.type === 'tags') wrap.append(tagsControl(f, id, get, changed));

    // Fill in the saved value.
    const input = wrap.querySelector('input, textarea, select');
    if (f.type === 'checkbox') input.checked = v === true;
    else if (f.type === 'multiselect') wrap.querySelectorAll('input').forEach(i => { i.checked = (v || f.default || []).includes(i.value); });
    else if (f.type !== 'tags' && v !== undefined && v !== null) input.value = String(v);
    if (f.type === 'multiselect' && v === undefined && f.default) set([...f.default]);
    wrap.append(el('p', { class: 'error', id: id + '-err' }));
    return wrap;
  }

  function tagsControl(f, id, get, changed) {
    const box = el('div', { class: 'tags' });
    const input = el('input', { id, type: 'text', placeholder: f.placeholder || 'Type and press Enter', autocomplete: 'off' });
    const list = () => Array.isArray(get()) ? get() : [];
    const draw = () => {
      box.querySelectorAll('.chip').forEach(c => c.remove());
      for (const t of list()) box.insertBefore(el('span', { class: 'chip' }, document.createTextNode(t),
        el('button', { type: 'button', 'aria-label': `Remove ${t}`, text: '×', onclick: () => { changed(list().filter(x => x !== t)); draw(); } })), input);
    };
    const add = () => {
      const parts = input.value.split(',').map(s => s.trim()).filter(Boolean);
      if (!parts.length) return;
      const have = list(), lower = have.map(x => x.toLowerCase());
      changed([...have, ...parts.filter(p => !lower.includes(p.toLowerCase()))]);
      input.value = ''; draw();
    };
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); }
      else if (e.key === 'Backspace' && !input.value && list().length) { changed(list().slice(0, -1)); draw(); }
    });
    input.addEventListener('blur', add);
    box.append(input);
    draw();
    return box;
  }

  function listControl(f) {
    const wrap = el('div', { class: 'field', 'data-key': f.id });
    wrap.append(el('div', { class: 'label' }, document.createTextNode(f.label), f.min ? el('span', { class: 'req', text: '*' }) : null));
    if (f.help) wrap.append(el('p', { class: 'help', text: f.help }));
    const rows = el('div');
    const items = () => (answers[f.id] ||= []);
    const draw = () => {
      rows.replaceChildren();
      items().forEach((item, i) => {
        const grid = el('div', { class: 'row-grid' });
        for (const s of f.fields) grid.append(control(s, `${f.id}.${i}.${s.id}`, () => item[s.id], v => { item[s.id] = v; }));
        rows.append(el('div', { class: 'row' }, el('div', { class: 'row-head' }, document.createTextNode(`${i + 1}`),
          el('button', { type: 'button', class: 'btn link', text: 'Remove', onclick: () => { items().splice(i, 1); draw(); queueSave(); } })), grid));
      });
      add.hidden = f.max && items().length >= f.max;
    };
    const add = el('button', { type: 'button', class: 'btn small add', text: `+ ${f.addText || 'Add'}`, onclick: () => { items().push({}); draw(); rows.lastChild?.querySelector('input')?.focus(); } });
    if (!items().length) for (let i = 0; i < Math.max(1, f.min || 0); i++) items().push({});
    draw();
    wrap.append(rows, add, el('p', { class: 'error' }));
    return wrap;
  }

  function render() {
    document.title = form.title || 'Onboarding';
    $('brandName').textContent = form.brand?.name || 'Onboarding';
    if (/^#[0-9a-f]{3,8}$/i.test(form.brand?.accent || '')) document.documentElement.style.setProperty('--accent', form.brand.accent);
    $('title').textContent = form.title || '';
    $('intro').textContent = form.intro || '';
    $('submit').textContent = form.submitText || 'Send';
    const f = $('form'); f.replaceChildren(); $('steps').replaceChildren();
    for (const s of form.sections) {
      const set = el('fieldset', { id: 's-' + s.id }, el('legend', { text: s.title }));
      if (s.help) set.append(el('p', { class: 'section-help', text: s.help }));
      for (const field of s.fields) set.append(field.type === 'list' ? listControl(field) : control(field, field.id, () => answers[field.id], v => { answers[field.id] = v; }));
      f.append(set);
      $('steps').append(el('a', { href: '#', 'data-section': s.id, text: s.title, onclick: e => { e.preventDefault(); set.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }));
    }
    lock(locked);
  }

  function lock(on) {
    locked = on;
    document.querySelectorAll('#form fieldset').forEach(s => { s.disabled = on; });
    $('actions').hidden = on;
  }
  function banner() {
    const b = $('banner');
    b.hidden = status === 'open';
    b.textContent = status === 'imported' ? 'The team has imported your answers, so this form is now read-only. Contact them to change anything.'
      : status === 'submitted' ? 'Sent. You can still change anything and send again until the team imports your answers.' : '';
  }

  // ---------- Save and send ----------
  function queueSave() { if (locked) return; $('saved').textContent = 'Unsaved changes'; clearTimeout(saveTimer); saveTimer = setTimeout(save, 1500); }
  async function save() {
    clearTimeout(saveTimer); saveTimer = null;
    if (saving || locked) return;
    saving = true;
    try { const r = await api({ answers }); $('saved').textContent = `Saved ${time(r.saved_at)}`; }
    catch (e) { $('saved').textContent = e.status === 410 || e.status === 401 ? e.message : 'Not saved: check your connection'; }
    finally { saving = false; }
  }
  function showErrors(errors) {
    document.querySelectorAll('.field.invalid').forEach(w => { w.classList.remove('invalid'); w.querySelector(':scope > .error').textContent = ''; });
    document.querySelectorAll('.steps a.err').forEach(a => a.classList.remove('err'));
    const list = el('ul'), sections = new Set();
    for (const [key, msg] of Object.entries(errors)) {
      const w = document.querySelector(`.field[data-key="${CSS.escape(key)}"]`);
      if (w) {
        w.classList.add('invalid');
        w.querySelector(':scope > .error').textContent = msg;
        const s = w.closest('fieldset'); sections.add(s.id.slice(2));
        const name = w.querySelector('label, .label')?.textContent.replace(/\*$/, '') || key;
        list.append(el('li', {}, el('a', { href: '#', text: `${s.querySelector('legend').textContent} · ${name}: ${msg}`, onclick: e => { e.preventDefault(); w.scrollIntoView({ behavior: 'smooth', block: 'center' }); w.querySelector('input, textarea, select')?.focus({ preventScroll: true }); } })));
      } else list.append(el('li', { text: msg }));
    }
    sections.forEach(id => document.querySelector(`.steps a[data-section="${CSS.escape(id)}"]`)?.classList.add('err'));
    const sum = $('summary');
    sum.replaceChildren(el('b', { text: 'A few answers need a fix before sending:' }), list);
    sum.hidden = false;
    document.querySelector('.field.invalid')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  async function submit() {
    clearTimeout(saveTimer); saveTimer = null;
    $('submit').disabled = true;
    try {
      const r = await api({ answers, submit: true });
      status = r.status; showErrors({}); $('summary').hidden = true;
      $('saved').textContent = `Sent ${time(r.submitted_at)}`;
      $('doneText').textContent = form.doneText || 'Thank you.';
      $('app').hidden = true; $('actions').hidden = true; $('done').hidden = false;
      window.scrollTo(0, 0);
    } catch (e) {
      if (e.status === 422) showErrors(e.data.errors || {});
      else if (e.status === 409) { status = 'imported'; banner(); lock(true); }
      else notice(e.message);
    } finally { $('submit').disabled = false; }
  }

  $('save').addEventListener('click', save);
  $('submit').addEventListener('click', submit);
  $('edit').addEventListener('click', () => { $('done').hidden = true; $('app').hidden = false; banner(); lock(false); });
  window.addEventListener('beforeunload', e => { if (saveTimer) { save(); e.preventDefault(); } });

  if (!token) { notice('This page needs the full link the team sent you, including everything after the #.'); return; }
  api().then(r => {
    form = r.form; answers = r.answers || {}; status = r.status;
    locked = status === 'imported';
    render(); banner();
    if (r.saved_at) $('saved').textContent = `Saved ${time(r.saved_at)}`;
    $('app').hidden = false;
  }).catch(e => notice(e.status ? e.message : "Couldn't reach the server. Check your connection and reload."));
})();
