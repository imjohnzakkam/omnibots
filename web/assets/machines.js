// Machine identity: glyphs, colours, chips and the editor. A classic script that sets window.Machines.
// Pair it with machines.css. It renders HTML strings (escaped) and one DOM editor; it never
// touches the page on load, so it is safe to include anywhere after logos.js.
//
// Glyphs: drawn for this app on a 24 px grid, stroke only, to match `.icon` in app.css
// (stroke currentColor, width 1.7, round caps and joins). Keep about 2 px of padding inside the
// 24 px box, and no fills, so every glyph has the same optical weight.
//
// Colours: see the comment above the palette in machines.css. The ids here must match
// MACHINE_GLYPHS / MACHINE_COLORS in server/machines.ts (test/machines.test.ts checks this).
(() => {
  const HOST_ID = 'local';
  const NAME_MAX = 40;

  /** id → { label, svg } where svg is the inner markup for a 24×24 viewBox. */
  const glyphs = {
    laptop: { label: 'Laptop', svg: '<rect x="4" y="5" width="16" height="11" rx="1.6"/><path d="M2 19h20"/>' },
    desktop: { label: 'Desktop', svg: '<rect x="3" y="3.5" width="18" height="13" rx="2"/><path d="M3 13h18M12 16.5v4M8.5 20.5h7"/>' },
    mini: { label: 'Mac mini', svg: '<rect x="3" y="8" width="18" height="8" rx="2.4"/><path d="M6 19h12M16.5 12h.01"/>' },
    server: { label: 'Server', svg: '<rect x="4" y="3.5" width="16" height="7.5" rx="1.8"/><rect x="4" y="13" width="16" height="7.5" rx="1.8"/><path d="M7.5 7.25h.01M7.5 16.75h.01M11 7.25h5.5M11 16.75h5.5"/>' },
    cloud: { label: 'Cloud', svg: '<path d="M7 18.5h10.25a3.75 3.75 0 0 0 .35-7.48A5.5 5.5 0 0 0 6.9 10.6 4 4 0 0 0 7 18.5Z"/>' },
    house: { label: 'Home', svg: '<path d="M3.5 11 12 4l8.5 7"/><path d="M6 9.5v10.5h12V9.5"/><path d="M10 20v-5h4v5"/>' },
    building: { label: 'Office', svg: '<rect x="5" y="3" width="14" height="17.5" rx="1.6"/><path d="M8.5 7h2M13.5 7h2M8.5 10.5h2M13.5 10.5h2M8.5 14h2M13.5 14h2M10.5 20.5v-3h3v3"/>' },
    bolt: { label: 'Bolt', svg: '<path d="M13 2.75 5 13.25h6.25L10.75 21.25l8.25-10.5h-6.25L13 2.75Z"/>' },
    terminal: { label: 'Terminal', svg: '<rect x="3" y="4" width="18" height="16" rx="2.2"/><path d="m7 9.25 3 2.75-3 2.75M12.5 15h4.5"/>' },
    flask: { label: 'Lab', svg: '<path d="M9 3.5h6M10 3.5V9l-5.3 9.1A1.6 1.6 0 0 0 6.1 20.5h11.8a1.6 1.6 0 0 0 1.4-2.4L14 9V3.5"/><path d="M7.4 15h9.2"/>' },
    rocket: { label: 'Rocket', svg: '<path d="M12 2.75c2.6 2 3.9 4.9 3.9 8.4v5.1H8.1v-5.1c0-3.5 1.3-6.4 3.9-8.4Z"/><path d="M8.1 12.5 5.5 15v3.5l2.6-2.25M15.9 12.5l2.6 2.5v3.5l-2.6-2.25M10.5 19.25 12 21.25l1.5-2"/><circle cx="12" cy="9.5" r="1.4"/>' },
    cube: { label: 'Box', svg: '<path d="M12 2.75 20 7.25v9.5l-8 4.5-8-4.5v-9.5l8-4.5Z"/><path d="m4 7.25 8 4.5 8-4.5M12 11.75v9.5"/>' },
    globe: { label: 'Globe', svg: '<circle cx="12" cy="12" r="8.75"/><path d="M3.25 12h17.5M12 3.25c2.3 2.4 3.4 5.3 3.4 8.75S14.3 18.35 12 20.75C9.7 18.35 8.6 15.45 8.6 12S9.7 5.65 12 3.25Z"/>' },
    phone: { label: 'Phone', svg: '<rect x="6.5" y="2.75" width="11" height="18.5" rx="2.4"/><path d="M10.75 18h2.5"/>' },
  };

  /** id → { label, var }. `var` is the CSS custom property in machines.css (light and dark values). */
  const colors = {
    berry: { label: 'Berry', var: '--machine-berry', light: '#740f3f', dark: '#da124c' },
    clay: { label: 'Clay', var: '--machine-clay', light: '#7d634c', dark: '#f9cfaa' },
    gold: { label: 'Gold', var: '--machine-gold', light: '#a67a1f', dark: '#c59f2d' },
    olive: { label: 'Olive', var: '--machine-olive', light: '#2f5200', dark: '#d4e03a' },
    teal: { label: 'Teal', var: '--machine-teal', light: '#4a8e80', dark: '#4eafa3' },
    ocean: { label: 'Ocean', var: '--machine-ocean', light: '#2a6a76', dark: '#377983' },
    violet: { label: 'Violet', var: '--machine-violet', light: '#8e56fc', dark: '#8056e9' },
    plum: { label: 'Plum', var: '--machine-plum', light: '#640990', dark: '#d694ff' },
  };
  /** The "no colour" choice: the glyph is drawn in ink (the text colour). */
  const NONE = { label: 'None', var: '--text' };

  const AGENT_NAMES = { codex: 'Codex', claude: 'Claude Code', ollama: 'Ollama' };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const glyphId = (id) => (Object.hasOwn(glyphs, id) ? id : 'desktop');
  const colorId = (id) => (id && Object.hasOwn(colors, id) ? id : null);

  /** A glyph as an <svg> string. Colour comes from the surrounding `data-mcolor` (or currentColor). */
  function glyph(id, opts = {}) {
    const g = glyphs[glyphId(id)];
    const cls = ['icon', 'm-glyph', opts.className].filter(Boolean).join(' ');
    const label = opts.label ? ` role="img" aria-label="${esc(opts.label)}"` : ' aria-hidden="true"';
    return `<svg class="${cls}" viewBox="0 0 24 24"${label} focusable="false">${g.svg}</svg>`;
  }

  /**
   * A machine chip: coloured glyph + name. `machine` is { id, name, glyph, color } as the API returns it.
   * opts: { size: 'sm' | 'md' (default) | 'lg', plain: true for no frame, title: tooltip text, swatch: true to add a colour dot }.
   */
  function chip(machine, opts = {}) {
    const m = machine ?? {};
    const color = colorId(m.color);
    const cls = ['m-chip', `m-chip--${opts.size ?? 'md'}`, opts.plain ? 'm-chip--plain' : '', opts.className ?? ''].filter(Boolean).join(' ');
    const title = opts.title ?? m.name;
    const swatch = opts.swatch && color ? '<span class="m-swatch" aria-hidden="true"></span>' : '';
    return `<span class="${cls}"${color ? ` data-mcolor="${color}"` : ''}${title ? ` title="${esc(title)}"` : ''} data-machine-id="${esc(m.id ?? '')}">`
      + glyph(m.glyph) + swatch + `<span class="m-chip-name">${esc(m.name ?? 'Unknown machine')}</span></span>`;
  }

  /**
   * An agent on a machine, e.g. "[Claude mark] Claude Code | [glyph] MacBook Pro".
   * The vendor mark is not our brand, so it stays in neutral ink on its own side of a divider;
   * only the machine glyph carries the machine colour. `agent` is an id ('claude') or { id, name }.
   * opts: { compact: true } hides the agent name (the mark still has an accessible label).
   */
  function agentChip(agent, machine, opts = {}) {
    const a = typeof agent === 'string' ? { id: agent } : agent ?? {};
    const name = a.name ?? AGENT_NAMES[a.id] ?? a.id ?? 'Agent';
    const mark = window.OMNIBOTS_LOGOS?.[a.id] ?? `<span class="m-agent-initial">${esc(name.slice(0, 1).toUpperCase())}</span>`;
    const m = machine ?? {};
    const color = colorId(m.color);
    const label = `${name} on ${m.name ?? 'unknown machine'}`;
    return `<span class="m-agent-chip${opts.compact ? ' m-agent-chip--compact' : ''}" role="group" aria-label="${esc(label)}" title="${esc(label)}">`
      + `<span class="m-agent-side"><span class="m-agent-mark" aria-hidden="true">${mark}</span>`
      + (opts.compact ? '' : `<span class="m-agent-name">${esc(name)}</span>`) + '</span>'
      + '<span class="m-divider" aria-hidden="true"></span>'
      + `<span class="m-machine-side"${color ? ` data-mcolor="${color}"` : ''}>${glyph(m.glyph)}<span class="m-chip-name">${esc(m.name ?? 'Unknown machine')}</span></span>`
      + '</span>';
  }

  // ---------- Data ----------

  let list = [];
  async function load() {
    const res = await fetch('/api/machines', { cache: 'no-store', headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Couldn’t load machines (HTTP ${res.status}).`);
    list = (await res.json()).machines ?? [];
    return list;
  }
  const get = (id) => list.find((m) => m.id === id) ?? null;
  /** Replaces the cached list, e.g. from a websocket push. */
  const setList = (machines) => { list = Array.isArray(machines) ? machines : []; return list; };

  async function save(id, body) {
    const res = await fetch('/api/machines/' + encodeURIComponent(id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Couldn’t save (HTTP ${res.status}). Try again.`);
    const i = list.findIndex((m) => m.id === data.id);
    if (i >= 0) list[i] = data; else list.push(data);
    return data;
  }

  // ---------- Editor ----------

  let uid = 0;

  /**
   * A small editor for one machine's name, glyph and colour. Returns a <form>.
   * Glyph and colour save as soon as they change; the name saves on Enter or when the field loses focus.
   * Each save PUTs /api/machines/:id and then calls onChange(updatedMachine).
   */
  function picker(machine, onChange) {
    let saved = { ...machine };
    const n = ++uid;
    const form = document.createElement('form');
    form.className = 'm-picker';
    form.noValidate = true;
    form.setAttribute('aria-label', 'Machine identity');

    const glyphOpts = Object.entries(glyphs).map(([id, g]) => `
      <label class="m-opt" title="${esc(g.label)}">
        <input class="m-sr" type="radio" name="m-glyph-${n}" value="${id}">
        <span class="m-opt-face">${glyph(id)}</span><span class="m-sr">${esc(g.label)}</span>
      </label>`).join('');
    const colorOpts = [['', NONE], ...Object.entries(colors)].map(([id, c]) => `
      <label class="m-opt m-opt--swatch" title="${esc(c.label)}">
        <input class="m-sr" type="radio" name="m-color-${n}" value="${id}">
        <span class="m-opt-face"${id ? ` data-mcolor="${id}"` : ''}><span class="m-swatch${id ? '' : ' m-swatch--none'}"></span></span><span class="m-sr">${esc(c.label)}</span>
      </label>`).join('');

    form.innerHTML = `
      <div class="m-picker-preview" aria-hidden="true"></div>
      <div class="m-field">
        <label class="m-label" for="m-name-${n}">Name</label>
        <div class="m-name-row">
          <input class="m-input" id="m-name-${n}" name="name" type="text" maxlength="${NAME_MAX}" autocomplete="off" spellcheck="false" required>
          <button class="m-reset" type="button" data-reset-name title="Use the Mac’s own name">Reset</button>
        </div>
      </div>
      <fieldset class="m-field">
        <legend class="m-label">Icon <span class="m-current" data-glyph-label></span></legend>
        <div class="m-grid m-grid--glyphs">${glyphOpts}</div>
      </fieldset>
      <fieldset class="m-field">
        <legend class="m-label">Colour <span class="m-current" data-color-label></span></legend>
        <div class="m-grid m-grid--colors">${colorOpts}</div>
      </fieldset>
      <p class="m-status" role="status" aria-live="polite"></p>`;

    const nameInput = form.querySelector('.m-input');
    const status = form.querySelector('.m-status');
    const preview = form.querySelector('.m-picker-preview');

    function render(m) {
      nameInput.value = m.name ?? '';
      const g = glyphId(m.glyph), c = colorId(m.color);
      form.querySelectorAll(`input[name="m-glyph-${n}"]`).forEach((r) => { r.checked = r.value === g; });
      form.querySelectorAll(`input[name="m-color-${n}"]`).forEach((r) => { r.checked = r.value === (c ?? ''); });
      form.querySelector('[data-glyph-label]').textContent = glyphs[g].label;
      form.querySelector('[data-color-label]').textContent = c ? colors[c].label : NONE.label;
      preview.innerHTML = chip({ ...m, name: m.name || ' ' }, { size: 'lg' });
      form.querySelector('[data-reset-name]').hidden = !m.defaults || m.name === m.defaults.name;
    }

    let pending = Promise.resolve();
    function commit(body) {
      // Saves run one after another, so a fast tap sequence ends on the last choice.
      pending = pending.then(async () => {
        status.textContent = 'Saving…';
        status.classList.remove('m-status--error');
        try {
          saved = await save(saved.id, body);
          render(saved);
          status.textContent = 'Saved';
          if (typeof onChange === 'function') onChange(saved);
        } catch (err) {
          render(saved);
          status.textContent = err.message;
          status.classList.add('m-status--error');
        }
      });
      return pending;
    }

    let sentName = null;
    function commitName() {
      const name = nameInput.value.trim();
      if (name === (saved.name ?? '') || name === sentName) { nameInput.value = name; return; }
      if (!name || name.length > NAME_MAX) {
        status.textContent = `Use 1 to ${NAME_MAX} characters for the name.`;
        status.classList.add('m-status--error');
        return;
      }
      sentName = name;
      commit({ name }).then(() => { sentName = null; });
    }

    form.addEventListener('submit', (e) => { e.preventDefault(); commitName(); });
    nameInput.addEventListener('blur', commitName);
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && nameInput.value !== saved.name) { e.stopPropagation(); render(saved); }
    });
    nameInput.addEventListener('input', () => {
      preview.innerHTML = chip({ ...saved, name: nameInput.value || ' ' }, { size: 'lg' });
    });
    form.querySelector('[data-reset-name]').addEventListener('click', () => commit({ name: null }));
    form.addEventListener('change', (e) => {
      const t = e.target;
      if (t.name === `m-glyph-${n}`) commit({ glyph: t.value });
      else if (t.name === `m-color-${n}`) commit({ color: t.value || null });
    });

    render(saved);
    return form;
  }

  window.Machines = {
    HOST_ID,
    NAME_MAX,
    glyphs,
    colors,
    none: NONE,
    esc,
    glyph,
    chip,
    agentChip,
    picker,
    load,
    get,
    setList,
    save,
    get list() { return list; },
    /** The hub Mac this server runs on (after load()). */
    host: () => get(HOST_ID),
  };
})();
