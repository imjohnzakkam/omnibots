(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const mq = matchMedia('(max-width: 860px)');
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  };
  // Older versions saved preferences under "kz-…" keys; move them to "omnibots-…" once.
  try {
    const OLD = 'kz-';
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(OLD)) continue;
      const nk = 'omnibots-' + k.slice(OLD.length);
      if (localStorage.getItem(nk) == null) localStorage.setItem(nk, localStorage.getItem(k));
      localStorage.removeItem(k);
    }
  } catch {}

  const GiB = 1024 ** 3;
  const fmtRate = (b) => (b == null ? '–' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB/s' : (b / 1e3).toFixed(0) + ' KB/s');
  const fmtUptime = (s) => {
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    return 'up ' + (d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`);
  };
  const fmtAgo = (ts) => {
    const s = Math.round((Date.now() - ts) / 1000);
    if (s < 60) return 'now';
    if (s < 3600) return Math.round(s / 60) + 'm';
    if (s < 86400) return Math.round(s / 3600) + 'h';
    return Math.round(s / 86400) + 'd';
  };
  const fmtDur = (ms) => (ms == null ? '' : ms < 60000 ? (ms / 1000).toFixed(1) + 's' : Math.floor(ms / 60000) + 'm ' + Math.round((ms % 60000) / 1000) + 's');
  const esc = (str) => String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const setText = (sel, v) => $$(sel).forEach((el) => (el.textContent = v));
  const AGENT_NAME = { codex: 'Codex', claude: 'Claude Code' };
  const AGENT_INITIAL = { codex: 'C', claude: 'A', hermes: 'H', ollama: 'O' };
  /** The agent's brand mark (OpenAI for Codex, Anthropic for Claude Code), or its initial as a fallback. */
  const agentMark = (id) => window.OMNIBOTS_LOGOS?.[id] ?? esc(AGENT_INITIAL[id] ?? '?');
  /** Omni's flat glyph in a state (idle, working, needs, done, problem, stopped); empty if omni.js is missing. */
  const Omni = window.Omni;
  const omniSvg = (state, opts) => (Omni ? Omni.svg(state, opts) : '');
  /** Machine identity (machines.js). The hub Mac is Machines.host() once loaded. */
  const M = window.Machines;

  /** Short error codes from the API, in words. Anything else is already a sentence. */
  const ERROR_TEXT = {
    unauthorized: 'You’ve been signed out. Sign in again.',
    bad_origin: 'Blocked: this request didn’t come from the omnibots page.',
    not_found: 'That no longer exists. It may have been deleted on another device.',
    invalid_request: 'omnibots didn’t understand that request. Reload the page and try again.',
    invalid_subscription: 'This browser sent a notification setup omnibots can’t use.',
    bad_name: 'That screenshot name isn’t valid.',
  };
  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) location.href = '/login';
    if (!res.ok) throw new Error(ERROR_TEXT[data.error] ?? data.error ?? `The server returned an error (HTTP ${res.status}).`);
    return data;
  }

  /* ---------- Markdown (small and safe: everything is escaped first) ---------- */
  function md(src) {
    const blocks = [];
    let text = String(src ?? '').replace(/```[^\n]*\n([\s\S]*?)(```|$)/g, (_, code) => {
      blocks.push(`<pre><code>${esc(code.replace(/\n$/, ''))}</code></pre>`);
      return `\u0000${blocks.length - 1}\u0000`;
    });
    const inline = (s) => esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label) => (/<code>/.test(label) ? label : `<code>${label}</code>`)); // local file links: show the name
    const out = [];
    for (const para of text.split(/\n{2,}/)) {
      const t = para.trim();
      if (!t) continue;
      const m = t.match(/^\u0000(\d+)\u0000$/);
      if (m) { out.push(blocks[Number(m[1])]); continue; }
      const lines = t.split('\n');
      if (lines.every((l) => /^\s*([-*]|\d+\.)\s+/.test(l))) {
        const ordered = /^\s*\d+\./.test(lines[0]);
        out.push(`<${ordered ? 'ol' : 'ul'}>${lines.map((l) => `<li>${inline(l.replace(/^\s*([-*]|\d+\.)\s+/, ''))}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
      } else if (/^#{1,6}\s/.test(t) && lines.length === 1) {
        out.push(`<h4>${inline(t.replace(/^#+\s*/, ''))}</h4>`);
      } else {
        out.push(`<p>${lines.map(inline).join('<br>').replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[Number(i)])}</p>`);
      }
    }
    return out.join('');
  }

  /* ---------- Icons ---------- */
  const I = {
    check: '<span class="check-ico"><svg class="icon" viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg></span>',
    command: '<svg class="icon" viewBox="0 0 24 24"><path d="m5 8 4 4-4 4M12 16h7"/></svg>',
    edit: '<svg class="icon" viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
    read: '<svg class="icon" viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/></svg>',
    search: '<svg class="icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="m20 20-4-4"/></svg>',
    web: '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 3 2.5 14 0 17M12 3.5c-2.5 3-2.5 14 0 17"/></svg>',
    tool: '<svg class="icon" viewBox="0 0 24 24"><path d="M14 6a4 4 0 0 0 5 5l-8 8a2 2 0 0 1-3-3l8-8a4 4 0 0 0-2-2z"/></svg>',
    computer: '<svg class="icon" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
    warn: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17h.01"/></svg>',
    x: '<svg class="icon" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    tick: '<svg class="icon" viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
  };
  const toolIcon = (t) => I[t] ?? (t === 'mcp' || t === 'agent' || t === 'plan' ? I.tool : I.tool);

  /* ---------- Sidebar (collapsible on desktop) ---------- */
  const setSide = (collapsed) => { document.body.classList.toggle('side-collapsed', collapsed); store.set('omnibots-side', collapsed ? '1' : '0'); };
  setSide(store.get('omnibots-side') === '1');
  $('#sideCollapse').onclick = () => setSide(true);
  $('#sideExpand').onclick = () => setSide(false);
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === '\\' && !mq.matches) { e.preventDefault(); setSide(!document.body.classList.contains('side-collapsed')); }
  });

  /* ---------- Theme, drawer, tabs ---------- */
  $('#themeToggle').onclick = () => window.omnibotsTheme.toggle();
  const closeDrawer = () => document.body.classList.remove('drawer');
  $('#openDrawer').onclick = () => document.body.classList.add('drawer');
  $('#scrim').onclick = () => { closeDrawer(); if (typeof togglePop === 'function') togglePop(null, false); };

  /* ---------- Swipe to open/close the sidebar (phones) ----------
     Swipe right anywhere to pull the sidebar out, swipe left to push it back. It follows the finger;
     a quick flick or dragging past 40% completes it. Vertical scrolling, typing, sliders, sheets and
     anything that scrolls sideways are left alone. */
  (() => {
    const sidebar = $('.sidebar'), scrim = $('#scrim');
    const IGNORE = 'input, textarea, select, button.ep-model-row, .ep-slider, .popover, .modal-scrim, .attach-row, pre, code, .terminal, .c-pills, .omni-stage';
    let g = null; // gesture state

    const scrollsSideways = (el) => {
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        const ox = getComputedStyle(n).overflowX;
        if ((ox === 'auto' || ox === 'scroll') && n.scrollWidth > n.clientWidth + 2) return true;
      }
      return false;
    };
    const setDrag = (px) => {
      const w = g.width;
      const x = Math.max(0, Math.min(w, px)); // how far the sidebar is out, 0..w
      sidebar.style.transition = 'none';
      scrim.style.transition = 'none';
      sidebar.style.transform = `translateX(${x - w}px)`;
      scrim.style.opacity = String(x / w);
      scrim.style.pointerEvents = 'none';
      g.x = x;
    };
    const clearDrag = () => {
      for (const el of [sidebar, scrim]) { el.style.transition = ''; el.style.transform = ''; el.style.opacity = ''; el.style.pointerEvents = ''; }
    };

    document.addEventListener('touchstart', (e) => {
      if (!mq.matches || e.touches.length !== 1) return;
      if (document.body.classList.contains('modal-open') || document.body.classList.contains('kb-open')) return;
      const t = e.touches[0], target = e.target;
      if (!(target instanceof Element) || target.closest(IGNORE) || scrollsSideways(target)) return;
      const open = document.body.classList.contains('drawer');
      g = { x0: t.clientX, y0: t.clientY, t0: Date.now(), open, axis: null, width: sidebar.getBoundingClientRect().width, x: open ? 1e9 : 0 };
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (!g) return;
      const t = e.touches[0];
      const dx = t.clientX - g.x0, dy = t.clientY - g.y0;
      if (!g.axis) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        const horizontal = Math.abs(dx) > Math.abs(dy) * 1.3;
        // Only a rightward pull opens; only a leftward push closes.
        if (!horizontal || (!g.open && dx < 0) || (g.open && dx > 0)) { g = null; return; }
        g.axis = 'x';
      }
      e.preventDefault(); // we own this gesture now: no vertical scroll underneath
      setDrag(g.open ? g.width + dx : dx);
    }, { passive: false });

    const end = () => {
      if (!g) return;
      const moved = g.axis === 'x';
      if (moved) {
        const dt = Math.max(1, Date.now() - g.t0);
        const speed = (g.x - (g.open ? g.width : 0)) / dt; // px per ms, + = opening
        const shouldOpen = speed > 0.4 ? true : speed < -0.4 ? false : g.x > g.width * 0.4;
        clearDrag();
        document.body.classList.toggle('drawer', shouldOpen);
      }
      g = null;
    };
    document.addEventListener('touchend', end);
    document.addEventListener('touchcancel', () => { if (g?.axis) { clearDrag(); } g = null; });
  })();

  const desktopViews = { overview: ['running', 'screen', 'system', 'processes', 'agents'], activity: ['activity'] };
  const mobileViews = { agents: ['running', 'screen', 'agents'], system: ['system', 'processes', 'activity'] };
  let seg = 'overview', tab = 'chat';
  function showSections(list) {
    $$('.section').forEach((s) => (s.hidden = !list.includes(s.dataset.sec)));
    const act = $('#activity');
    act.scrollTop = act.scrollHeight;
  }
  function renderView() {
    if (mq.matches) {
      document.body.dataset.mtab = tab;
      $$('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === tab));
      if (mobileViews[tab]) showSections(mobileViews[tab]);
    } else {
      document.body.dataset.mtab = 'chat';
      $$('#segmented button').forEach((b) => b.classList.toggle('on', b.dataset.seg === seg));
      showSections(desktopViews[seg]);
    }
  }
  $$('#segmented button').forEach((b) => (b.onclick = () => { seg = b.dataset.seg; renderView(); }));
  $$('.tab').forEach((t) => (t.onclick = () => { tab = t.dataset.tab; renderView(); }));
  mq.addEventListener('change', renderView);
  renderView();

  /* ---------- Phone keyboard ----------
     iOS doesn't resize the page when the keyboard opens; it scrolls it. Size the app to the
     visible area instead, so the composer sits right on the keyboard, and hide the tab bar. */
  const vv = window.visualViewport;
  function fitToViewport() {
    const root = document.documentElement;
    if (!vv || !mq.matches) {
      root.style.removeProperty('--app-h');
      document.body.classList.remove('kb-open');
      return;
    }
    root.style.setProperty('--app-h', `${Math.round(vv.height)}px`);
    document.body.classList.toggle('kb-open', root.clientHeight - vv.height > 150);
    // Undo iOS panning the page; sheets are sized to the visible area, so fields stay in view.
    if (window.scrollY || vv.offsetTop) window.scrollTo(0, 0);
    // Keep the focused field visible inside an open sheet (it scrolls itself, not the page).
    const f = document.activeElement;
    if (f && f.closest?.('.modal-body')) requestAnimationFrame(() => f.scrollIntoView({ block: 'nearest' }));
  }
  vv?.addEventListener('resize', fitToViewport);
  vv?.addEventListener('scroll', fitToViewport);
  mq.addEventListener('change', fitToViewport);
  fitToViewport();

  /* =====================================================================
     State
     ===================================================================== */
  const S = {
    agents: [],            // descriptors from /api/agents
    projects: [],
    convs: new Map(),      // id -> conversation
    running: [],           // active runs
    current: null,         // conversation id, or null = new chat
    items: new Map(),      // current conversation: id -> item
    partial: new Map(),    // current conversation: itemId -> streamed text
  };

  /* ---------- Omni in the wordmark: reflects every run at a glance ---------- */
  const agentsText = (n) => `${n} agent${n === 1 ? '' : 's'}`;
  /** Omni's one-line status for the wordmark tooltip, e.g. "Omni: 2 agents waiting on you". */
  function globalLabel() {
    const waiting = S.running.filter((r) => r.waiting).length;
    if (waiting) return `Omni: ${agentsText(waiting)} waiting on you`;
    if (S.running.length) return `Omni: ${agentsText(S.running.length)} working`;
    return 'Omni: nothing running';
  }
  let globalState = null;
  function renderGlobalState() {
    const next = S.running.some((r) => r.waiting) ? 'needs' : S.running.length ? 'working' : 'idle';
    const label = globalLabel();
    const changed = next !== globalState;
    globalState = next;
    for (const el of $$('[data-omni-live]')) {
      if (changed) {
        if (!el.firstElementChild) el.innerHTML = omniSvg(next);
        else Omni?.setState(el.firstElementChild, next);
        el.dataset.state = next;
      }
      el.title = label;
    }
  }
  renderGlobalState();

  /* ---------- Composer: agent, model, thinking, project, tools ---------- */
  // What the next message will use. New chats start from each agent's defaults
  // (Codex: GPT-6.2-Sol, high; Claude: Opus 5.5, medium); inside a chat it mirrors the chat,
  // and a change applies from the next message on.
  const sel = { agent: 'codex', model: '', effort: '', project: '', access: 'ask', computer: false };
  const agentById = (id) => S.agents.find((a) => a.id === id);
  const EFFORT_LABEL = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High', max: 'Max', ultra: 'Ultra' };
  const currentConv = () => (S.current ? S.convs.get(S.current) : null);
  const shortModel = (label) => label.replace(/^GPT-/, '').replace(/-/g, ' ').replace(/^Claude Code default$/, 'Default');

  function modelsOf(agent, extra) {
    const list = agent?.models ?? [];
    return extra && !list.some((m) => m.id === extra) ? [...list, { id: extra, label: extra, efforts: list[0]?.efforts ?? [] }] : list;
  }
  function effortsFor(agentId, modelId) {
    const agent = agentById(agentId);
    const m = modelsOf(agent, modelId).find((x) => x.id === modelId);
    return m?.efforts?.length ? m.efforts : agent?.models[0]?.efforts ?? [];
  }
  function pickEffort(agentId, modelId, pref) {
    const agent = agentById(agentId);
    const efforts = effortsFor(agentId, modelId);
    const m = agent?.models.find((x) => x.id === modelId);
    return [pref, agent?.defaultEffort, m?.defaultEffort, 'medium'].find((e) => e && efforts.includes(e)) ?? efforts[0] ?? '';
  }

  /** Reset the selection from the open chat, or from defaults for a new chat. */
  function renderPickers() {
    const conv = currentConv();
    const firstAvailable = S.agents.find((a) => a.available)?.id ?? 'codex';
    const saved = store.get('omnibots-agent');
    sel.agent = conv?.agent ?? (agentById(saved)?.available ? saved : firstAvailable);
    sel.model = conv?.model ?? agentById(sel.agent)?.defaultModel ?? '';
    sel.effort = pickEffort(sel.agent, sel.model, conv?.effort ?? undefined);
    const savedProject = store.get('omnibots-project');
    sel.project = conv?.cwd ?? (S.projects.some((p) => p.path === savedProject) ? savedProject : S.projects[0]?.path ?? '');
    sel.access = conv?.access ?? 'ask';
    sel.computer = conv ? !!conv.computer_use : false;
    renderComposerControls();
  }

  function renderComposerControls() {
    const conv = currentConv();
    const agent = agentById(sel.agent);
    const model = modelsOf(agent, sel.model).find((m) => m.id === sel.model);
    const efforts = effortsFor(sel.agent, sel.model);

    // Effort pill
    $('#pillModel').textContent = model ? shortModel(model.label) : '';
    $('#pillEffort').textContent = sel.effort ? EFFORT_LABEL[sel.effort] ?? sel.effort : 'Thinking';

    // Effort popover header
    $('#agentIco').innerHTML = agentMark(sel.agent);
    $('#agentIco').title = AGENT_NAME[sel.agent] ?? '';
    $('#thinkVal').textContent = sel.effort ? EFFORT_LABEL[sel.effort] ?? sel.effort : 'Not adjustable';
    $('#modelLabel').textContent = model ? model.label : 'Choose a model';
    $('#modelNote').textContent = conv ? 'Applies from your next message in this chat.' : '';

    // Slider
    $('#thinkBox').hidden = !efforts.length;
    const range = $('#thinkRange');
    range.max = String(Math.max(0, efforts.length - 1));
    range.value = String(Math.max(0, efforts.indexOf(sel.effort)));
    const pct = efforts.length > 1 ? (Number(range.value) / (efforts.length - 1)) * 100 : 0;
    $('#thinkSlider').style.setProperty('--f', String(pct / 100));
    $('#thinkTicks').innerHTML = efforts.map((e, i) => {
      const f = efforts.length > 1 ? i / (efforts.length - 1) : 0;
      return `<i style="left:calc(8px + (100% - 16px) * ${f})" class="${i <= Number(range.value) ? 'in' : ''}"></i>`;
    }).join('');
    $('#thinkMin').textContent = EFFORT_LABEL[efforts[0]] ?? '';
    $('#thinkMax').textContent = EFFORT_LABEL[efforts[efforts.length - 1]] ?? '';
    const defaultEffort = pickEffort(sel.agent, sel.model, conv?.effort ?? undefined);
    $('#epReset').hidden = sel.effort === defaultEffort;

    // Model page: agents + models
    $('#agentSeg').innerHTML = S.agents.map((a) => `
      <button class="${a.id === sel.agent ? 'on' : ''}" data-agent="${esc(a.id)}" ${!a.available || (conv && a.id !== conv.agent) ? 'disabled' : ''}
        title="${esc(a.available ? a.name : a.unavailableReason ?? 'Not available')}"><span class="pick-ico">${agentMark(a.id)}</span>${esc(a.name)}</button>`).join('');
    $$('#agentSeg button').forEach((b) => (b.onclick = () => {
      sel.agent = b.dataset.agent;
      store.set('omnibots-agent', sel.agent);
      sel.model = agentById(sel.agent)?.defaultModel ?? '';
      sel.effort = pickEffort(sel.agent, sel.model);
      renderComposerControls();
    }));
    $('#modelList').innerHTML = modelsOf(agent, sel.model).map((m) => `
      <button class="model-opt${m.id === sel.model ? ' on' : ''}" data-model="${esc(m.id)}">
        <span class="mo-text"><span>${esc(m.label)}</span>${m.description ? `<small>${esc(m.description)}</small>` : ''}</span>
        <svg class="icon mo-check" viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>
      </button>`).join('');
    $$('#modelList .model-opt').forEach((b) => (b.onclick = () => {
      sel.model = b.dataset.model;
      sel.effort = pickEffort(sel.agent, sel.model, sel.effort);
      showEffortPage();
      renderComposerControls();
    }));

    // + menu
    const projects = S.projects.some((p) => p.path === sel.project) || !sel.project ? S.projects : [...S.projects, { path: sel.project, name: sel.project.split('/').pop() }];
    const options = projects.map((p) => `<option value="${esc(p.path)}">${esc(p.name)}</option>`).join('');
    const projSel = $('#projSel');
    if (projSel.dataset.opts !== options) { projSel.innerHTML = options; projSel.dataset.opts = options; }
    projSel.value = sel.project;
    projSel.disabled = !!conv;
    const projName = projects.find((p) => p.path === sel.project)?.name;
    $('#projNote').textContent = conv ? 'Fixed for this chat' : `${AGENT_NAME[sel.agent] ?? 'The agent'} works here`;
    $('#cuSwitch').checked = sel.computer;
    $('#autoSwitch').checked = sel.access === 'auto';
    $('#autoNote').textContent = 'Asks you only about risky actions';

    // Small pills in the composer row: the project, and anything switched on
    const I_FOLDER = '<svg class="icon" viewBox="0 0 24 24"><path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/></svg>';
    const I_SCREEN = '<svg class="icon" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>';
    const I_LOCK = '<svg class="icon" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
    const pills = [];
    if (projName) pills.push(`<button class="c-pill small" data-open="plus" title="Project: ${esc(projName)}">${I_FOLDER}<span>${esc(projName)}</span></button>`);
    if (sel.computer) pills.push(`<span class="c-pill small on" title="Computer use is on">${I_SCREEN}<span>Screen</span><button class="x" data-off="computer" aria-label="Turn off computer use">×</button></span>`);
    if (sel.access === 'auto') pills.push(`<span class="c-pill small" title="Auto-approve is on: safe actions run without asking, risky ones still ask">${I_LOCK}<span>Auto</span><button class="x" data-off="auto" aria-label="Turn off auto-approve">×</button></span>`);
    $('#pills').innerHTML = pills.join('');
    $$('#pills [data-open="plus"]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); togglePop('plus', true); }));
    $$('#pills [data-off]').forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      if (b.dataset.off === 'computer') sel.computer = false; else sel.access = 'ask';
      renderComposerControls();
    }));

    noteChatChange();
  }

  $('#thinkRange').addEventListener('input', (e) => {
    const efforts = effortsFor(sel.agent, sel.model);
    sel.effort = efforts[Number(e.target.value)] ?? sel.effort;
    renderComposerControls();
  });
  $('#epReset').onclick = () => {
    const conv = currentConv();
    if (!conv) sel.model = agentById(sel.agent)?.defaultModel ?? sel.model;
    sel.effort = pickEffort(sel.agent, sel.model, conv?.effort ?? undefined);
    renderComposerControls();
  };
  const showEffortPage = () => { $('#epMain').hidden = false; $('#epModels').hidden = true; };
  $('#epModelBtn').onclick = () => { $('#epMain').hidden = true; $('#epModels').hidden = false; };
  $('#epBack').onclick = showEffortPage;

  const setProject = (v) => { sel.project = v; store.set('omnibots-project', v); renderComposerControls(); };
  $('#projSel').onchange = (e) => setProject(e.target.value);
  $('#cuSwitch').onchange = (e) => { sel.computer = e.target.checked; renderComposerControls(); };
  $('#autoSwitch').onchange = (e) => { sel.access = e.target.checked ? 'auto' : 'ask'; renderComposerControls(); };

  // Popovers (bottom sheets on phones)
  let openPop = null;
  function togglePop(which, force) {
    const next = (force ?? openPop !== which) ? which : null;
    for (const [name, pop, btn] of [['model', '#modelPop', '#modelBtn'], ['plus', '#plusPop', '#plusBtn']]) {
      $(pop).hidden = name !== next;
      $(btn).setAttribute('aria-expanded', String(name === next));
    }
    if (next === 'model') showEffortPage();
    openPop = next;
  }
  $('#modelBtn').onclick = (e) => { e.stopPropagation(); togglePop('model'); };
  $('#plusBtn').onclick = (e) => { e.stopPropagation(); togglePop('plus'); };
  $$('.popover').forEach((p) => p.addEventListener('click', (e) => e.stopPropagation()));
  document.addEventListener('click', () => openPop && togglePop(null, false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openPop) togglePop(null, false); });

  // In an open chat, say when the next message will use different settings.
  function noteChatChange() {
    const conv = currentConv();
    if (!conv) { input.placeholder = `Give ${AGENT_NAME[sel.agent] ?? 'the agent'} a task…`; return; }
    if (runningOf(conv.id)) return;
    const changed = sel.model !== (conv.model ?? '') || (sel.effort || null) !== (conv.effort ?? null) || sel.computer !== !!conv.computer_use;
    const model = modelsOf(agentById(sel.agent), sel.model).find((m) => m.id === sel.model);
    input.placeholder = changed
      ? `Next message: ${model?.label ?? sel.model} · ${EFFORT_LABEL[sel.effort] ?? sel.effort} thinking${sel.computer ? ' · computer use' : ''}`
      : `Reply to ${AGENT_NAME[conv.agent] ?? 'the agent'}…`;
  }

  /* ---------- Conversation list ---------- */
  const runningOf = (id) => S.running.find((r) => r.conversationId === id);

  const SIDEBAR_LIMIT = 5;
  function renderConvList() {
    const all = [...S.convs.values()].sort((a, b) => b.updated_at - a.updated_at);
    const list = all.slice(0, SIDEBAR_LIMIT);
    // Keep the open chat visible even when it's older than the five most recent.
    const cur = S.current && S.convs.get(S.current);
    if (cur && !list.includes(cur)) list.push(cur);
    $('#convList').innerHTML = list.length
      ? list.map((c) => {
          const run = runningOf(c.id);
          const right = run?.waiting ? `<span class="c-wait" title="${esc(AGENT_NAME[c.agent] ?? 'The agent')} needs your OK">${omniSvg('needs')}<span>Needs you</span></span>`
            : run ? `<span class="c-run">${omniSvg('working', { title: 'Working' })}</span>`
            : c.status === 'error' ? `<span class="c-err">${omniSvg('problem', { title: 'The last run ended with an error' })}</span>`
            : `<span class="c-time">${fmtAgo(c.updated_at)}</span>`;
          const del = run ? '' : `<span class="c-del" role="button" tabindex="0" data-del="${esc(c.id)}" title="Delete chat" aria-label="Delete chat"><svg class="icon" viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></span>`;
          return `<button class="conv${c.id === S.current ? ' active' : ''}" data-id="${esc(c.id)}"><span class="c-ico">${agentMark(c.agent)}</span><span class="c-title">${esc(c.title)}</span>${right}${del}</button>`;
        }).join('')
      : '<div class="empty">No chats yet</div>';
    if (all.length > SIDEBAR_LIMIT) $('#convList').insertAdjacentHTML('beforeend', `<button class="show-all" data-all="chats">All chats (${all.length})</button>`);
    $$('.conv').forEach((b) => (b.onclick = () => { openConversation(b.dataset.id); closeDrawer(); }));
    $$('#convList .c-del').forEach((x) => {
      const go = (ev) => { ev.stopPropagation(); ev.preventDefault(); deleteChat(x.dataset.del); };
      x.onclick = go;
      x.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') go(ev); };
    });
    $$('#convList .show-all').forEach((b) => (b.onclick = () => { closeDrawer(); openPalette('', 'chats'); }));

    const waiting = S.running.reduce((n, r) => n + (r.waiting || 0), 0);
    $('#drawerBadge').hidden = !waiting;
    $('#tabBadge').hidden = !waiting;
    renderGlobalState();
  }

  function renderRunning() {
    const el = $('#running');
    $('#runCount').textContent = S.running.length ? `${S.running.length} running` : '';
    $('#kill').hidden = !S.running.length;
    el.innerHTML = S.running.length
      ? S.running.map((r) => `
        <div class="row link" data-id="${esc(r.conversationId)}">
          <span class="r-state${r.waiting ? ' needs' : ''}">${omniSvg(r.waiting ? 'needs' : 'working')}</span>
          <div class="r-main"><div class="r-top"><div class="r-title">${esc(r.title)}</div>
            <button class="r-stop" data-stop="${esc(r.conversationId)}" aria-label="Stop ${esc(AGENT_NAME[r.agent] ?? 'agent')}: ${esc(r.title)}">Stop</button></div>
            <div class="r-sub">${M ? M.agentChip(r.agent, hostMachine(), { compact: true }) : esc(AGENT_NAME[r.agent] ?? r.agent)}</div>
            <div class="r-sub">${r.waiting ? '<span class="r-wait">Needs you</span>' : `<span class="r-since" data-since="${Number(r.startedAt)}">Working ${fmtDur(Date.now() - r.startedAt)}</span>`}${r.model ? `<span aria-hidden="true">·</span><span class="r-model">${esc(r.model)}</span>` : ''}</div></div>
        </div>`).join('')
      : '<div class="empty">No agents running</div>';
    $$('.row.link', el).forEach((row) => (row.onclick = (e) => {
      if (e.target.closest('[data-stop]')) return;
      openConversation(row.dataset.id);
      tab = 'chat'; renderView();
    }));
    $$('[data-stop]', el).forEach((b) => (b.onclick = () => { b.disabled = true; stopOne(b.dataset.stop).finally(() => (b.disabled = false)); }));
  }
  // Tick the "Working 2m 10s" labels without re-rendering rows (keeps Omni's animation steady).
  setInterval(() => $$('#running [data-since]').forEach((el) => (el.textContent = 'Working ' + fmtDur(Date.now() - Number(el.dataset.since)))), 5000);

  /** Stops one chat's run and tells the user if the agent didn't actually stop. */
  async function stopOne(id) {
    try {
      const r = await api('POST', `/api/conversations/${id}/cancel`);
      const who = AGENT_NAME[S.convs.get(id)?.agent] ?? 'The agent';
      if (r.outcome === 'refused') alert(`${who} didn’t accept the stop request${r.error ? ` (${r.error})` : ''} and is still running. Use “Stop all agents” to force it.`);
    } catch (e) {
      alert(e.message);
    }
  }

  $('#kill').onclick = async () => {
    if (!confirm(`Stop ${S.running.length === 1 ? 'the running agent' : `all ${agentsText(S.running.length)}`} on ${hostName}?`)) return;
    try {
      const r = await api('POST', '/api/agents/stop-all');
      if (r.stillRunning) alert(`${agentsText(r.stillRunning)} still running after the stop request. The activity log has the details.`);
      else if (r.finished && !r.stopped) alert('Nothing to stop. Those agents had already finished.');
    } catch (e) {
      alert(e.message);
    }
  };

  /* ---------- Timeline ---------- */
  const thread = $('#thread'), messages = $('#messages');
  const nearBottom = () => messages.scrollHeight - messages.scrollTop - messages.clientHeight < 120;
  const scrollDown = (force) => { if (force || nearBottom()) messages.scrollTop = messages.scrollHeight; };

  // The 3D figure on the empty chat. three.js loads on first use; the figure is destroyed as soon
  // as a conversation opens (or the empty chat is drawn again).
  let welcomeFig = null;
  function dropWelcomeFigure() {
    thread.classList.remove('is-welcome');
    if (!welcomeFig) return;
    welcomeFig.then((c) => c?.destroy());
    welcomeFig = null;
  }

  function renderWelcome() {
    dropWelcomeFigure();
    const ideas = [
      ['Explain this project', "Look at this project and summarise what it does, how it's structured, and anything that looks broken."],
      ['Run the tests', "Run the project's tests. If anything fails, find the cause and propose a fix, but ask before changing files."],
      ['Where was I?', "Check git status and recent commits, then tell me what I was last working on and what's unfinished."],
      ['Free up space', "List the 10 largest folders in my home directory and suggest what's safe to clean up. Don't delete anything."],
    ];
    thread.classList.add('is-welcome');
    thread.innerHTML = `
      <div class="welcome">
        <div class="omni-stage" role="img" aria-label="Omni, ready"></div>
        <h2>What should your machines do?</h2>
        <p>Agents run on <b data-host-name>${esc(hostName)}</b> and keep working after you close this page.</p>
        <div class="suggestions">${ideas.map(([label, prompt]) => `<button class="suggestion" data-s="${esc(prompt)}">${esc(label)}</button>`).join('')}</div>
      </div>`;
    $$('.suggestion', thread).forEach((b) => (b.onclick = () => { input.value = b.dataset.s; input.dispatchEvent(new Event('input')); input.focus(); }));
    if (Omni) welcomeFig = Omni.mount3d($('.omni-stage', thread), { state: 'idle', interactive: true });
  }

  function itemEl(id) {
    return thread.querySelector(`[data-item="${CSS.escape(id)}"]`);
  }

  // Insert an element at its place in the sequence (items can arrive out of order).
  function place(el, seq) {
    el.dataset.seq = seq;
    const after = [...thread.children].find((c) => c.dataset.seq && Number(c.dataset.seq) > seq);
    thread.insertBefore(el, after ?? $('#working') ?? null);
  }

  function lastKindBefore(seq) {
    let best = null;
    for (const it of S.items.values()) if (it.seq < seq && (!best || it.seq > best.seq)) best = it;
    return best?.kind;
  }

  function renderItem(item) {
    let el = itemEl(item.id);
    const fresh = !el;
    const conv = S.convs.get(S.current);
    const d = item.data;

    if (item.kind === 'user') {
      el ??= document.createElement('div');
      el.className = 'u-wrap';
      const files = (d.attachments ?? []).map((a) => a.image
        ? `<a class="u-img" href="/api/uploads/${esc(a.id)}" target="_blank" rel="noopener"><img loading="lazy" alt="${esc(a.name)}" src="/api/uploads/${esc(a.id)}"></a>`
        : `<a class="u-file" href="/api/uploads/${esc(a.id)}" download><svg class="icon" viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/></svg><span>${esc(a.name)}</span></a>`).join('');
      el.innerHTML = (files ? `<div class="u-attach">${files}</div>` : '') + (d.text ? `<div class="u-msg">${esc(d.text)}</div>` : '');
    } else if (item.kind === 'assistant') {
      el ??= document.createElement('div');
      const prev = lastKindBefore(item.seq);
      const showWho = !prev || prev === 'user';
      el.className = 'a-block';
      el.innerHTML = (showWho ? `<div class="who"><span class="avatar">${agentMark(conv?.agent)}</span>${esc(AGENT_NAME[conv?.agent] ?? '')}</div>` : '') +
        `<div class="a-msg md">${md(d.text)}</div>`;
    } else if (item.kind === 'tool') {
      el ??= document.createElement('div');
      // Screenshots stay folded away; tap a step to see what the agent saw.
      const open = el.classList.contains('open');
      el.className = 'tool' + (open ? ' open' : '');
      const state = d.status === 'running' ? '<span class="spinner"></span>'
        : d.status === 'done' ? I.check
        : d.status === 'declined' ? 'Declined' : 'Failed';
      const shotHtml = d.shot ? `<a class="tool-shot" href="/api/shots/${esc(d.shot)}" target="_blank" rel="noopener"><img loading="lazy" alt="What the agent saw" src="/api/shots/${esc(d.shot)}"></a>` : '';
      const body = shotHtml + [d.detail, d.output].filter(Boolean).map((t) => `<pre>${esc(t)}</pre>`).join('');
      el.innerHTML = `
        <button class="tool-row"><span class="t-ico">${toolIcon(d.tool)}</span>
          <span class="t-title${d.tool === 'command' ? ' mono' : ''}">${esc(d.title || 'Tool')}</span>
          <span class="t-state ${esc(d.status)}">${state}</span></button>
        ${body ? `<div class="tool-body">${body}</div>` : ''}`;
      $('.tool-row', el).onclick = () => body && el.classList.toggle('open');
    } else if (item.kind === 'approval') {
      el ??= document.createElement('div');
      const pending = d.status === 'pending';
      el.className = 'approval ' + (pending ? 'pending' : 'done');
      const who = AGENT_NAME[conv?.agent] ?? 'The agent';
      const resolvedText = {
        allowed: d.decision === 'allow_session' ? 'Allowed for this chat' : 'Allowed',
        answered: 'Answered', denied: 'Denied', expired: 'Expired after 30 min without an answer', cancelled: 'Cancelled',
      }[d.status] ?? d.status;
      let actions = '';
      if (pending && d.kind === 'question' && d.options?.length) {
        actions = d.options.map((o) => `<button class="btn btn-ghost" data-answer="${esc(o.id)}" title="${esc(o.description ?? '')}">${esc(o.label)}</button>`).join('') +
          '<button class="btn btn-ghost" data-decision="deny">Skip</button>';
      } else if (pending) {
        actions = '<button class="btn btn-primary" data-decision="allow">Allow</button>' +
          (d.allowSession ? '<button class="btn btn-ghost" data-decision="allow_session" title="Allow this for the rest of this chat">Allow for chat</button>' : '') +
          '<button class="btn btn-ghost" data-decision="deny">Deny</button>';
      }
      const chosen = d.optionId != null ? d.options?.find((o) => o.id === d.optionId)?.label : null;
      const headIcon = pending ? omniSvg('needs') : d.status === 'allowed' || d.status === 'answered' ? I.tick : I.x;
      el.innerHTML = `
        <div class="approval-head">${headIcon}<span>${pending ? esc(d.kind === 'question' ? `${who} has a question` : `${who} needs your OK`) : esc(resolvedText) + (chosen ? `: ${esc(chosen)}` : '')}</span></div>
        <div class="approval-title">${esc(d.title)}</div>
        ${d.detail ? `<pre>${esc(d.detail)}</pre>` : ''}
        ${d.reason ? `<div class="reason">${esc(d.reason)}</div>` : ''}
        ${pending ? `<div class="approval-actions">${actions}</div>` : ''}`;
      $$('[data-decision],[data-answer]', el).forEach((b) => (b.onclick = async () => {
        $$('button', el).forEach((x) => (x.disabled = true));
        const body = b.dataset.answer != null ? { decision: 'answer', optionId: b.dataset.answer } : { decision: b.dataset.decision };
        try { await api('POST', `/api/approvals/${encodeURIComponent(item.id)}`, body); }
        catch (e) { alert(e.message); $$('button', el).forEach((x) => (x.disabled = false)); }
      }));
    } else if (item.kind === 'notice') {
      el ??= document.createElement('div');
      el.className = 'notice';
      el.textContent = d.text;
    } else if (item.kind === 'turn') {
      el ??= document.createElement('div');
      const failed = d.status === 'failed';
      el.className = 'turn-foot' + (failed ? ' failed' : '');
      el.innerHTML = failed
        ? `${omniSvg('problem')}<span>${esc(d.error || `${AGENT_NAME[conv?.agent] ?? 'The agent'} stopped with an error.`)}</span>`
        : `${omniSvg(d.status === 'interrupted' ? 'stopped' : 'done')}<span class="tf-label">${d.status === 'interrupted' ? 'Stopped' : 'Done'}</span>${d.durationMs ? `<span>· ${fmtDur(d.durationMs)}</span>` : ''}${d.costUsd ? `<span>· $${d.costUsd.toFixed(3)}</span>` : ''}`;
    } else {
      return;
    }
    el.dataset.item = item.id;
    if (fresh) place(el, item.seq);
  }

  function renderPartial(itemId) {
    const text = S.partial.get(itemId) ?? '';
    let el = itemEl(itemId);
    if (!el) {
      el = document.createElement('div');
      el.className = 'a-block';
      el.dataset.item = itemId;
      const conv = S.convs.get(S.current);
      const lastSeq = Math.max(0, ...[...S.items.values()].map((i) => i.seq));
      const prev = lastKindBefore(lastSeq + 0.5);
      el.innerHTML = (!prev || prev === 'user' ? `<div class="who"><span class="avatar">${agentMark(conv?.agent)}</span>${esc(AGENT_NAME[conv?.agent] ?? '')}</div>` : '') +
        '<div class="a-msg md streaming"></div>';
      place(el, lastSeq + 0.5);
    }
    $('.a-msg', el).innerHTML = md(text);
  }

  function renderWorking() {
    const conv = S.convs.get(S.current);
    const run = conv && runningOf(conv.id);
    let w = $('#working');
    if (run && !run.waiting) {
      if (!w) {
        w = document.createElement('div');
        w.id = 'working';
        w.className = 'working';
        thread.appendChild(w);
      }
      const text = `${AGENT_NAME[conv.agent]} is working…`;
      // Only redraw when the text changes, so Omni's loop isn't restarted on every streamed item.
      if (w.dataset.text !== text) { w.innerHTML = `${omniSvg('working')}<span>${esc(text)}</span>`; w.dataset.text = text; }
    } else w?.remove();
  }

  function renderComposerState() {
    const conv = S.current ? S.convs.get(S.current) : null;
    const busy = !!(conv && runningOf(conv.id));
    document.body.classList.toggle('has-conv', !!conv);
    $('#send').hidden = busy;
    $('#stop').hidden = !busy;
    input.placeholder = busy ? `${AGENT_NAME[conv.agent]} is working…` : conv ? `Reply to ${AGENT_NAME[conv.agent] ?? 'the agent'}…` : `Give ${AGENT_NAME[sel.agent] ?? 'the agent'} a task…`;
    if (conv && !busy) noteChatChange();
    $('#send').disabled = busy || pendingFiles.some((a) => a.uploading) || (!input.value.trim() && !pendingFiles.some((a) => a.id));
  }

  function renderHeader() {
    const conv = S.current ? S.convs.get(S.current) : null;
    $('#chatTitle').textContent = conv ? conv.title : 'New chat';
    const proj = conv ? conv.cwd.split('/').pop() : '';
    const metaText = conv ? `${conv.model ?? 'default model'}${conv.effort ? ' · ' + conv.effort : ''} · ${proj} · ${conv.access === 'auto' ? 'auto-approve' : 'asks first'}${conv.computer_use ? ' · computer use' : ''}` : '';
    $('#chatMeta').innerHTML = conv
      ? `${M ? M.agentChip(conv.agent, hostMachine()) : esc(AGENT_NAME[conv.agent])}<span class="meta-text">${esc(metaText)}</span>`
      : '';
    $('#deleteChat').hidden = !conv || !!runningOf(conv.id);
    $('#mTitle').innerHTML = conv ? esc(conv.title) : '<span class="wordmark">omnibots</span>';
    renderComposerState();
    renderWorking();
  }

  async function openConversation(id, { replace = false } = {}) {
    S.current = id;
    S.items.clear();
    S.partial.clear();
    dropWelcomeFigure();
    thread.innerHTML = '';
    history[replace ? 'replaceState' : 'pushState'](null, '', id ? `#c=${id}` : '#');
    renderConvList();
    renderPickers();
    renderHeader();
    if (!id) return renderWelcome();
    try {
      const snap = await api('GET', `/api/conversations/${id}`);
      if (S.current !== id) return;
      S.convs.set(id, snap.conversation);
      for (const it of snap.items) { S.items.set(it.id, it); renderItem(it); }
      for (const [itemId, text] of Object.entries(snap.partial ?? {})) { S.partial.set(itemId, text); renderPartial(itemId); }
      renderPickers();
      renderHeader();
      scrollDown(true);
    } catch (e) {
      thread.innerHTML = `<div class="notice">${esc(e.message)}</div>`;
    }
  }
  window.addEventListener('popstate', () => openConversation(parseHash(), { replace: true }));
  const parseHash = () => (location.hash.match(/c=([\w-]+)/) || [])[1] ?? null;

  $('#newChat').onclick = () => { openConversation(null); closeDrawer(); input.focus(); };
  $('#sideNew').onclick = () => { openConversation(null); input.focus(); };
  $('#mNewChat').onclick = () => { openConversation(null); tab = 'chat'; renderView(); input.focus(); };

  async function deleteChat(id) {
    const who = AGENT_NAME[S.convs.get(id)?.agent] ?? 'The agent';
    if (!id || !confirm(`Delete this chat from omnibots? ${who}’s own session history on ${hostName} is kept.`)) return;
    await api('DELETE', `/api/conversations/${id}`).catch((e) => alert(e.message));
  }
  $('#deleteChat').onclick = () => deleteChat(S.current);

  const input = $('#input');

  /* ---------- Attachments ---------- */
  const MAX_FILE = 20 * 1024 * 1024;
  const pendingFiles = []; // { name, type, size, preview, id?, uploading, error? }
  const fileToBase64 = (f) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error(`Couldn’t read ${f.name || 'that file'}.`));
    r.readAsDataURL(f);
  });
  function renderAttachRow() {
    const row = $('#attachRow');
    row.hidden = !pendingFiles.length;
    row.innerHTML = pendingFiles.map((a, i) => `
      <div class="att${a.error ? ' err' : ''}" title="${esc(a.error ?? a.name)}">
        ${a.preview ? `<img alt="" src="${a.preview}">` : `<span class="att-file"><svg class="icon" viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/></svg>${esc(a.name)}</span>`}
        ${a.uploading ? '<span class="att-busy"><span class="spinner"></span></span>' : ''}
        <button type="button" class="att-x" data-i="${i}" aria-label="Remove ${esc(a.name)}">×</button>
      </div>`).join('');
    $$('.att-x', row).forEach((b) => (b.onclick = () => {
      const [a] = pendingFiles.splice(Number(b.dataset.i), 1);
      if (a?.preview) URL.revokeObjectURL(a.preview);
      renderAttachRow();
    }));
    renderComposerState();
  }
  function clearFiles() {
    pendingFiles.splice(0).forEach((a) => a.preview && URL.revokeObjectURL(a.preview));
    renderAttachRow();
  }
  async function addFile(f) {
    if (pendingFiles.length >= 10) return alert('You can attach up to 10 files per message.');
    if (f.size > MAX_FILE) return alert(`${f.name} is over the 20 MB limit.`);
    const a = { name: f.name || 'file', type: f.type || 'application/octet-stream', size: f.size, uploading: true,
      preview: /^image\/(png|jpe?g|gif|webp)$/.test(f.type) ? URL.createObjectURL(f) : null };
    pendingFiles.push(a);
    renderAttachRow();
    try {
      const r = await api('POST', '/api/uploads', { name: a.name, type: a.type, data: await fileToBase64(f) });
      a.id = r.id;
    } catch (e) {
      a.error = e.message;
    }
    a.uploading = false;
    renderAttachRow();
  }
  $('#attachBtn').onclick = () => { togglePop(null, false); $('#fileInput').click(); };
  $('#fileInput').onchange = (e) => { [...e.target.files].forEach(addFile); e.target.value = ''; };
  // Paste or drop images straight into the box
  input.addEventListener('paste', (e) => { const files = [...(e.clipboardData?.files ?? [])]; if (files.length) { e.preventDefault(); files.forEach(addFile); } });
  $('#composer').addEventListener('dragover', (e) => e.preventDefault());
  $('#composer').addEventListener('drop', (e) => { const files = [...(e.dataTransfer?.files ?? [])]; if (files.length) { e.preventDefault(); files.forEach(addFile); } });

  /* ---------- Composer ---------- */
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 200) + 'px';
    renderComposerState();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !mq.matches) { e.preventDefault(); send(); }
  });
  $('#send').onclick = send;
  for (const id of ['#send', '#stop', '#plusBtn', '#modelBtn']) $(id).addEventListener('pointerdown', (e) => e.preventDefault());
  $('#stop').onclick = async () => {
    $('#stop').disabled = true;
    await stopOne(S.current);
    $('#stop').disabled = false;
  };

  async function send() {
    if (pendingFiles.some((a) => a.uploading)) return;
    const attachments = pendingFiles.filter((a) => a.id).map((a) => a.id);
    const prompt = input.value.trim() || (attachments.length ? 'Have a look at the attached file(s).' : '');
    if (!prompt) return;
    $('#send').disabled = true;
    try {
      if (!S.current) {
        if (!sel.project) throw new Error('Choose a project first. Tap + to pick one.');
        const res = await api('POST', '/api/conversations', {
          agent: sel.agent, model: sel.model, effort: sel.effort || undefined,
          cwd: sel.project, access: sel.access, prompt, computerUse: sel.computer, attachments,
        });
        clearFiles();
        input.value = '';
        input.dispatchEvent(new Event('input'));
        await openConversation(res.id);
      } else {
        await api('POST', `/api/conversations/${S.current}/messages`, { prompt, model: sel.model, effort: sel.effort || undefined, computerUse: sel.computer, access: sel.access, attachments });
        clearFiles();
        input.value = '';
        input.dispatchEvent(new Event('input'));
        scrollDown(true);
      }
    } catch (e) {
      alert(e.message);
    }
    renderComposerState();
  }

  /* ---------- Live updates ---------- */
  function onConversation(c, running) {
    if (running) S.running = running;
    if (c?.deleted) {
      S.convs.delete(c.id);
      if (S.current === c.id) openConversation(null);
    } else if (c) S.convs.set(c.id, c);
    renderConvList();
    renderRunning();
    if (c && c.id === S.current) renderHeader();
  }

  function onItem({ conversationId, item }) {
    if (conversationId !== S.current) return;
    const stick = nearBottom();
    if (item.kind === 'assistant' && S.partial.has(item.id)) S.partial.delete(item.id);
    S.items.set(item.id, item);
    const existing = itemEl(item.id);
    if (existing && item.kind === 'assistant' && !existing.dataset.seq?.match(/^\d+$/)) existing.remove(); // replace the streaming draft
    renderItem(item);
    renderWorking();
    if (stick) scrollDown(true);
  }

  function onDelta({ conversationId, itemId, delta }) {
    if (conversationId !== S.current) return;
    const stick = nearBottom();
    S.partial.set(itemId, (S.partial.get(itemId) ?? '') + delta);
    renderPartial(itemId);
    if (stick) scrollDown(true);
  }

  /* ---------- Screen (computer use) ---------- */
  let computer = null;
  function renderComputer(c) {
    if (c) computer = { ...computer, ...c };
    const st = computer;
    if (!st) return;
    const shot = st.lastShot;
    $('#screenShot').hidden = !shot;
    if (shot) {
      $('#screenShot').href = `/api/shots/${shot.name}`;
      if ($('#screenImg').dataset.name !== shot.name) { $('#screenImg').src = `/api/shots/${shot.name}`; $('#screenImg').dataset.name = shot.name; }
      $('#screenMeta').textContent = 'last seen ' + new Date(shot.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } else $('#screenMeta').textContent = st.width ? `${st.width}×${st.height}` : '';
    const row = (on, label, yes = 'On', no = 'Off') => `<div class="perm"><span>${label}</span><span class="state ${on ? 'on' : 'off'}"><i></i>${on ? yes : no}</span></div>`;
    const granted = st.screenRecording && st.accessibility;
    $('#screenPerms').innerHTML = !st.available
      ? '<div class="perm"><span>Computer-use helper</span><span class="state off"><i></i>Not installed</span></div>'
      : row(!st.locked, 'Screen', 'Unlocked', 'Locked') + row(st.screenRecording, 'Screen Recording') + row(st.accessibility, 'Accessibility') +
        (!granted ? `<div class="hint">Turn these on for omnibots on ${esc(hostName)}: System Settings → Privacy &amp; Security.</div>`
          : st.locked ? `<div class="hint">${esc(hostName)} is locked, so agents can’t use the screen. Unlock it, for example with Screen Sharing from another Mac.</div>` : '');
  }

  /* =====================================================================
     Machine panels (Phase 0)
     ===================================================================== */
  const cpuHist = [];
  function drawSpark() {
    const n = 40, w = 100, h = 30;
    const pts = cpuHist.slice(-n);
    if (pts.length < 2) return;
    const step = w / (n - 1), x0 = w - step * (pts.length - 1);
    const d = pts.map((v, i) => `${i ? 'L' : 'M'}${(x0 + i * step).toFixed(1)} ${(h - 2 - (v / 100) * (h - 4)).toFixed(1)}`).join(' ');
    $('#sparkLine').setAttribute('d', d);
    $('#sparkArea').setAttribute('d', `${d} L${w} ${h} L${x0.toFixed(1)} ${h} Z`);
  }

  let hostName = 'your Mac';
  let hostInfo = null; // { name, chip, memTotal, ... } from the server's hello
  function renderHost(h) {
    hostInfo = h;
    $('#chip').textContent = h.chip;
    $('#memTotal').textContent = Math.round(h.memTotal / GiB) + ' GB';
    renderMachine();
  }

  /* ---------- Machine identity (name, glyph, colour) ---------- */
  /** The hub Mac as a machine record; falls back to the host's own name until /api/machines loads. */
  function hostMachine() {
    return M?.host() ?? { id: 'local', name: hostInfo?.name ?? 'your Mac', glyph: 'laptop', color: null };
  }
  function renderMachine() {
    const m = hostMachine();
    hostName = m.name || hostInfo?.name || 'your Mac';
    setText('[data-host-name]', hostName);
    const g = $('#hostGlyph');
    if (M) {
      g.innerHTML = M.glyph(m.glyph);
      if (m.color) g.dataset.mcolor = m.color; else g.removeAttribute('data-mcolor');
    }
    document.title = `omnibots · ${hostName}`;
    if (S.current) renderHeader();
    renderRunning();
  }
  function refreshMachines() {
    if (!M) return Promise.resolve();
    return M.load().then(renderMachine).catch(() => { /* keeps the host's own name */ });
  }

  // Editor sheet: the picker from machines.js saves each change itself.
  const machineModal = $('#machineModal');
  let machineReturn = null;
  function openMachineEditor() {
    if (!M) return;
    const body = $('#machineBody');
    const m = M.host();
    body.innerHTML = '';
    if (m) {
      body.insertAdjacentHTML('beforeend', '<p class="machine-intro">How this machine appears in omnibots, on every device.</p>');
      body.append(M.picker(m, renderMachine));
    } else {
      body.innerHTML = '<div class="empty">Couldn’t load this machine’s details. Try again in a moment.</div>';
      refreshMachines();
    }
    machineReturn = document.activeElement;
    machineModal.hidden = false;
    document.body.classList.add('modal-open');
    $('#hostBtn').setAttribute('aria-expanded', 'true');
    // On phones, don't pop the keyboard straight away.
    setTimeout(() => (mq.matches ? $('#machineClose') : $('input[name="name"]', body) ?? $('#machineClose'))?.focus(), 50);
  }
  function closeMachineEditor() {
    if (machineModal.hidden) return;
    document.activeElement?.blur?.(); // commits a typed name
    machineModal.hidden = true;
    document.body.classList.remove('modal-open');
    $('#hostBtn').setAttribute('aria-expanded', 'false');
    machineReturn?.focus?.();
    machineReturn = null;
  }
  $('#hostBtn').setAttribute('aria-expanded', 'false');
  $('#hostBtn').onclick = openMachineEditor;
  $('#machineClose').onclick = closeMachineEditor;
  machineModal.addEventListener('mousedown', (e) => { if (e.target === machineModal) closeMachineEditor(); });

  /** Keeps Tab inside an open sheet. */
  function trapFocus(e, container) {
    if (e.key !== 'Tab') return;
    const f = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', container)
      .filter((el) => !el.disabled && !el.hidden && el.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  document.addEventListener('keydown', (e) => {
    if (!machineModal.hidden) {
      if (e.key === 'Escape') { e.preventDefault(); closeMachineEditor(); } else trapFocus(e, machineModal);
    } else if (!$('#autoModal').hidden) {
      if (e.key === 'Escape') { e.preventDefault(); closeAutoEditor(); } else trapFocus(e, $('#autoModal'));
    }
  });

  function renderMetrics(m) {
    if (!m) return;
    cpuHist.push(m.cpu);
    if (cpuHist.length > 60) cpuHist.shift();
    $('#cpu').textContent = Math.round(m.cpu);
    drawSpark();
    const used = m.memUsed / GiB, pct = (m.memUsed / m.memTotal) * 100;
    $('#mem').textContent = used.toFixed(1);
    $('#memBar').style.width = pct.toFixed(0) + '%';
    $('#memBar').classList.toggle('hot', pct > 85);
    if (m.battery) {
      $('#bat').textContent = Math.round(m.battery.percent);
      $('#batUnit').textContent = '%';
      $('#batState').textContent = m.battery.charging ? 'Charging' : m.battery.onAC ? 'Plugged in' : 'On battery';
      $('#batBar').style.width = m.battery.percent + '%';
      $('#batBar').classList.toggle('hot', !m.battery.onAC && m.battery.percent < 20);
    } else {
      $('#bat').textContent = 'AC'; $('#batUnit').textContent = ''; $('#batState').textContent = 'No battery';
    }
    if (m.disk) {
      $('#disk').textContent = Math.round(m.disk.free / 1e9);
      $('#diskTotal').textContent = Math.round(m.disk.total / 1e9) + ' GB';
      const usedPct = (1 - m.disk.free / m.disk.total) * 100;
      $('#diskBar').style.width = usedPct.toFixed(0) + '%';
      $('#diskBar').classList.toggle('hot', usedPct > 90);
    }
    $('#down').textContent = fmtRate(m.net?.rxPerSec);
    $('#up').textContent = fmtRate(m.net?.txPerSec);
    $('#uptime').textContent = fmtUptime(m.uptimeSec);
    $('#procs').innerHTML = m.top.length
      ? m.top.map((p) => `<div class="row"><div class="r-main"><div class="r-title">${esc(p.name)}</div><div class="r-sub">PID ${p.pid} · ${(p.memBytes / 1024 ** 2).toFixed(0)} MB</div></div><span class="r-num">${p.cpu.toFixed(1)}%</span></div>`).join('')
      : '<div class="empty">No data yet</div>';
  }

  function renderAgentsInstalled(agents) {
    const installed = agents.filter((a) => a.installed).length;
    $('#agentCount').textContent = `${installed} of ${agents.length} installed`;
    $('#agents').innerHTML = agents.map((a) => {
      const status = !a.installed ? '<span class="status"><i class="dot"></i>Not installed</span>'
        : a.running ? '<span class="status ok"><i class="dot on"></i>Running</span>'
        : '<span class="status ok"><i class="dot on" style="animation:none"></i>Ready</span>';
      const sub = a.installed ? `${a.vendor}${a.version ? ' · v' + a.version : ''}` : a.vendor;
      return `<div class="row"><div class="avatar">${agentMark(a.id)}</div><div class="r-main"><div class="r-title">${esc(a.name)}</div><div class="r-sub">${esc(sub)}</div></div>${status}</div>`;
    }).join('');
  }

  const activity = $('#activity');
  function addEvent(e) {
    const t = new Date(e.ts);
    const ts = t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    const day = t.toDateString() === new Date().toDateString() ? '' : t.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ';
    const stick = activity.scrollHeight - activity.scrollTop - activity.clientHeight < 40;
    const ln = document.createElement('div');
    ln.className = 'ln';
    ln.innerHTML = `<span class="ts">${esc(day + ts)}</span><span class="k ${esc(e.kind)}">${esc(e.kind)}</span><span class="m">${esc(e.message)}</span>`;
    activity.appendChild(ln);
    while (activity.children.length > 300) activity.firstChild.remove();
    if (stick) activity.scrollTop = activity.scrollHeight;
  }

  function renderSessions(list) {
    const el = $('#devices');
    if (!list.length) return (el.innerHTML = '<div class="empty">No signed-in devices</div>');
    el.innerHTML = list.map((s) => `
      <div class="device">
        <svg class="icon" viewBox="0 0 24 24" style="color:var(--muted)">${/iPhone|Android/.test(s.device) ? '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>' : '<rect x="4" y="5" width="16" height="11" rx="1.6"/><path d="M2 19h20"/>'}</svg>
        <div class="d-main"><div class="d-name">${esc(s.device)}</div><div class="d-sub">${s.current ? 'This device' : fmtAgo(s.lastSeen) === 'now' ? 'active now' : fmtAgo(s.lastSeen) + ' ago'}</div></div>
        ${s.current ? '<span class="tag">You</span>' : `<button class="d-revoke" data-id="${esc(s.id)}" aria-label="Sign out ${esc(s.device)}">Sign out</button>`}
      </div>`).join('');
    $$('.d-revoke', el).forEach((b) => (b.onclick = async () => {
      b.disabled = true; b.textContent = '…';
      const res = await fetch('/api/sessions/' + encodeURIComponent(b.dataset.id), { method: 'DELETE' });
      if (!res.ok) { b.disabled = false; b.textContent = 'Retry'; }
    }));
  }

  $('#signOut').onclick = async () => {
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    location.href = '/login';
  };

  async function loadAgentsAndProjects() {
    try {
      const [a, p] = await Promise.all([api('GET', '/api/agents'), api('GET', '/api/projects')]);
      S.agents = a.agents;
      S.projects = p.projects;
      renderPickers();
    } catch { /* retried on reconnect */ }
  }

  /* ---------- Automations ---------- */
  S.automations = [];
  const fmtWhen = (ts) => {
    if (!ts) return '';
    const d = new Date(ts), now = new Date();
    const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === now.toDateString()) return `today ${t}`;
    if (d.toDateString() === new Date(now.getTime() + 86400000).toDateString()) return `tomorrow ${t}`;
    return `${d.toLocaleDateString([], { weekday: 'short' })} ${t}`;
  };
  function renderAutomations(list) {
    if (list) S.automations = list;
    const el = $('#autoList');
    el.innerHTML = S.automations.length
      ? S.automations.slice(0, SIDEBAR_LIMIT).map((a) => `
        <button class="auto${a.enabled ? '' : ' off'}" data-id="${esc(a.id)}">
          <span class="auto-main"><span class="auto-name">${esc(a.name)}</span>
            <span class="auto-sub">${esc(a.enabled ? `${a.scheduleText} · next ${fmtWhen(a.next_run_at)}` : 'Off')}</span></span>
          ${a.last_status === 'failed' || a.last_status === 'failed to start' ? `<span class="c-err">${omniSvg('problem', { title: 'The last run ended with an error' })}</span>` : ''}
        </button>`).join('')
      : '<div class="empty">No automations yet</div>';
    if (S.automations.length > SIDEBAR_LIMIT) el.insertAdjacentHTML('beforeend', `<button class="show-all">All automations (${S.automations.length})</button>`);
    $$('.auto', el).forEach((b) => (b.onclick = () => { openAutoEditor(S.automations.find((a) => a.id === b.dataset.id)); closeDrawer(); }));
    $$('.show-all', el).forEach((b) => (b.onclick = () => { closeDrawer(); openPalette('', 'automations'); }));
  }

  const autoForm = $('#autoForm');
  let editingAuto = null;
  function fillAutoModels(agentId, model, effort) {
    const f = autoForm.elements;
    const agent = agentById(agentId);
    f.model.innerHTML = (agent?.models ?? []).map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join('');
    f.model.value = model && agent?.models.some((m) => m.id === model) ? model : agent?.defaultModel ?? '';
    const efforts = effortsFor(agentId, f.model.value);
    f.effort.innerHTML = efforts.map((e) => `<option value="${esc(e)}">${esc(EFFORT_LABEL[e] ?? e)}</option>`).join('');
    f.effort.value = pickEffort(agentId, f.model.value, effort);
  }
  function syncWhen() {
    const t = autoForm.elements.stype.value;
    $$('[data-when]', autoForm).forEach((el) => {
      const w = el.dataset.when;
      el.hidden = !(w === 'time' ? t !== 'interval' : w === 'day' ? t === 'weekly' : t === 'interval');
    });
  }
  function openAutoEditor(a) {
    editingAuto = a ?? null;
    const f = autoForm.elements;
    $('#autoHeading').textContent = a ? 'Edit automation' : 'New automation';
    $('#autoError').textContent = '';
    f.name.value = a?.name ?? '';
    f.prompt.value = a?.prompt ?? '';
    const s = a?.schedule ?? { type: 'weekdays', time: '08:00' };
    f.stype.value = s.type;
    f.time.value = s.time ?? '08:00';
    f.day.value = String(s.day ?? 1);
    f.hours.value = String(s.hours ?? 4);
    f.agent.innerHTML = S.agents.map((x) => `<option value="${esc(x.id)}" ${x.available ? '' : 'disabled'}>${esc(x.name)}</option>`).join('');
    f.agent.value = a?.agent ?? sel.agent;
    fillAutoModels(f.agent.value, a?.model ?? undefined, a?.effort ?? undefined);
    f.cwd.innerHTML = S.projects.map((p) => `<option value="${esc(p.path)}">${esc(p.name)}</option>`).join('');
    f.cwd.value = a?.cwd ?? S.projects[0]?.path ?? '';
    f.computerUse.checked = !!a?.computer_use;
    f.auto.checked = a?.access === 'auto';
    f.enabled.checked = a ? !!a.enabled : true;
    $('#autoNext').textContent = a?.enabled && a.next_run_at ? `Next run ${fmtWhen(a.next_run_at)}` : '';
    $('#autoDelete').hidden = !a;
    $('#autoRun').hidden = !a;
    syncWhen();
    $('#autoModal').hidden = false;
    document.body.classList.add('modal-open');
    $('#autoBody').scrollTop = 0;
    if (!mq.matches) setTimeout(() => f.name.focus(), 50); // on phones, don't pop the keyboard straight away
  }
  const closeAutoEditor = () => {
    document.activeElement?.blur?.();
    $('#autoModal').hidden = true;
    document.body.classList.remove('modal-open');
    editingAuto = null;
  };
  $('#newAuto').onclick = () => { openAutoEditor(null); closeDrawer(); };
  $('#autoClose').onclick = closeAutoEditor;
  $('#autoModal').addEventListener('click', (e) => { if (e.target.id === 'autoModal') closeAutoEditor(); });
  autoForm.elements.stype.onchange = syncWhen;
  autoForm.elements.agent.onchange = () => fillAutoModels(autoForm.elements.agent.value);
  autoForm.elements.model.onchange = () => fillAutoModels(autoForm.elements.agent.value, autoForm.elements.model.value, autoForm.elements.effort.value);
  function autoBody() {
    const f = autoForm.elements;
    const t = f.stype.value;
    const schedule = t === 'interval' ? { type: t, hours: Number(f.hours.value) }
      : t === 'weekly' ? { type: t, day: Number(f.day.value), time: f.time.value } : { type: t, time: f.time.value };
    return {
      name: f.name.value.trim(), prompt: f.prompt.value.trim(), schedule, agent: f.agent.value, model: f.model.value,
      effort: f.effort.value || undefined, cwd: f.cwd.value, access: f.auto.checked ? 'auto' : 'ask',
      computerUse: f.computerUse.checked, enabled: f.enabled.checked,
    };
  }
  autoForm.onsubmit = async (e) => {
    e.preventDefault();
    $('#autoSave').disabled = true;
    try {
      await api(editingAuto ? 'PUT' : 'POST', editingAuto ? `/api/automations/${editingAuto.id}` : '/api/automations', autoBody());
      closeAutoEditor();
    } catch (err) { $('#autoError').textContent = err.message; }
    $('#autoSave').disabled = false;
  };
  $('#autoRun').onclick = async () => {
    if (!editingAuto) return;
    try {
      const r = await api('POST', `/api/automations/${editingAuto.id}/run`);
      closeAutoEditor();
      openConversation(r.conversationId);
    } catch (err) { $('#autoError').textContent = err.message; }
  };
  $('#autoDelete').onclick = async () => {
    if (!editingAuto || !confirm(`Delete the automation “${editingAuto.name}”? Chats from its earlier runs are kept.`)) return;
    try { await api('DELETE', `/api/automations/${editingAuto.id}`); closeAutoEditor(); } catch (err) { $('#autoError').textContent = err.message; }
  };

  /* ---------- Collapsible sidebar sections ---------- */
  for (const t of $$('[data-collapse]')) {
    const key = t.dataset.collapse;
    const apply = (collapsed) => {
      t.setAttribute('aria-expanded', String(!collapsed));
      $(`.collapsible[data-section="${key}"]`).hidden = collapsed;
    };
    apply(store.get(`omnibots-col-${key}`) === '1');
    t.onclick = () => {
      const collapsed = t.getAttribute('aria-expanded') === 'true';
      store.set(`omnibots-col-${key}`, collapsed ? '1' : '0');
      apply(collapsed);
    };
  }

  /* ---------- Search palette (⌘K) ---------- */
  const pal = $('#palette'), palInput = $('#palInput'), palResults = $('#palResults');
  let palItems = [], palActive = 0, palSeq = 0, palFocus = null, palTimer = null, palFilesTimer = null;
  const I_CHAT = '<svg class="icon" viewBox="0 0 24 24"><path d="M20 12a8 8 0 0 1-11.7 7.1L4 20l1-4.1A8 8 0 1 1 20 12z"/></svg>';
  const I_MSG = '<svg class="icon" viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h13"/></svg>';
  const I_AUTO = '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2"/></svg>';
  const I_FILE = '<svg class="icon" viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/></svg>';
  const I_DIR = '<svg class="icon" viewBox="0 0 24 24"><path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/></svg>';
  const I_ACT = '<svg class="icon" viewBox="0 0 24 24"><path d="m13 3-9 11h7l-1 7 9-11h-7z"/></svg>';
  const I_DOWN = '<svg class="icon" viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>';
  const fmtSize = (b) => (b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : b >= 1e3 ? Math.round(b / 1e3) + ' KB' : b + ' B');
  const highlight = (text, q) => {
    const t = esc(text);
    if (!q) return t;
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    return i < 0 ? t : esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
  };

  function actions() {
    const list = [
      { title: 'New chat', run: () => { openConversation(null); tab = 'chat'; renderView(); setTimeout(() => input.focus(), 60); } },
      { title: 'New automation', run: () => openAutoEditor(null) },
      { title: 'Switch light or dark mode', run: () => window.omnibotsTheme.toggle() },
    ];
    if (S.running.length) list.push({ title: 'Stop all agents', run: () => $('#kill').click() });
    return list.map((a) => ({ ...a, icon: I_ACT, group: 'Actions' }));
  }
  const chatItem = (c, q) => ({
    group: 'Chats', icon: c.automation_id ? I_AUTO : I_CHAT, title: highlight(c.title, q), raw: true,
    sub: `${AGENT_NAME[c.agent] ?? c.agent}`, meta: fmtAgo(c.updated_at), run: () => { openConversation(c.id); tab = 'chat'; renderView(); },
  });
  const autoItem = (a, q) => ({
    group: 'Automations', icon: I_AUTO, title: highlight(a.name, q), raw: true, sub: a.enabled ? a.scheduleText : 'Off',
    run: () => openAutoEditor(S.automations.find((x) => x.id === a.id) ?? a),
  });

  function renderPalette(q) {
    let group = '';
    palResults.innerHTML = palItems.length ? palItems.map((it, i) => {
      const head = it.group !== group ? `<div class="pal-group">${esc((group = it.group))}</div>` : '';
      return head + `<div class="pal-item${i === palActive ? ' on' : ''}" role="option" data-i="${i}">
        <span class="pal-ico">${it.icon}</span>
        <span class="pal-text"><span class="pal-title">${it.raw ? it.title : esc(it.title)}</span>${it.sub ? `<span class="pal-sub">${it.subRaw ? it.sub : esc(it.sub)}</span>` : ''}</span>
        ${it.meta ? `<span class="pal-meta">${esc(it.meta)}</span>` : ''}
        ${it.download ? `<a class="pal-dl" href="${it.download}" download title="Download" aria-label="Download">${I_DOWN}</a>` : ''}
      </div>`;
    }).join('') : `<div class="pal-empty">${q ? `No results for “${esc(q)}”` : ''}</div>`;
    $$('.pal-item', palResults).forEach((el) => {
      el.onmousemove = () => { if (palActive !== Number(el.dataset.i)) { palActive = Number(el.dataset.i); markActive(); } };
      el.onclick = (e) => { if (e.target.closest('.pal-dl')) return; runItem(Number(el.dataset.i)); };
    });
  }
  function markActive() {
    $$('.pal-item', palResults).forEach((el) => el.classList.toggle('on', Number(el.dataset.i) === palActive));
    $(`.pal-item[data-i="${palActive}"]`, palResults)?.scrollIntoView({ block: 'nearest' });
  }
  function runItem(i) {
    const it = palItems[i];
    if (!it) return;
    closePalette();
    it.run();
  }

  async function updatePalette() {
    const q = palInput.value.trim();
    const seq = ++palSeq;
    clearTimeout(palFilesTimer);
    if (!q) {
      const chats = [...S.convs.values()].sort((a, b) => b.updated_at - a.updated_at);
      palItems = palFocus === 'automations'
        ? S.automations.map((a) => autoItem({ ...a, scheduleText: a.scheduleText }, ''))
        : palFocus === 'chats'
          ? chats.map((c) => chatItem(c, ''))
          : [...actions(), ...chats.slice(0, 8).map((c) => chatItem(c, '')), ...S.automations.slice(0, 5).map((a) => autoItem(a, ''))];
      palActive = 0;
      return renderPalette('');
    }
    const ql = q.toLowerCase();
    const acts = actions().filter((a) => a.title.toLowerCase().includes(ql));
    let local = { chats: [], messages: [], automations: [] };
    try { local = await api('GET', `/api/search?q=${encodeURIComponent(q)}`); } catch { /* offline */ }
    if (seq !== palSeq) return;
    const msgChats = new Set(local.chats.map((c) => c.id));
    palItems = [
      ...acts,
      ...local.chats.map((c) => chatItem(c, q)),
      ...local.messages.filter((m) => !msgChats.has(m.conversationId)).map((m) => ({
        group: 'Messages', icon: I_MSG, title: esc(m.title), raw: true, sub: highlight(m.snippet, q), subRaw: true,
        meta: m.who === 'user' ? 'you' : AGENT_NAME[m.agent] ?? '', run: () => { openConversation(m.conversationId); tab = 'chat'; renderView(); },
      })),
      ...local.automations.map((a) => autoItem(a, q)),
    ];
    palActive = Math.min(palActive, Math.max(0, palItems.length - 1));
    renderPalette(q);
    // Files arrive a moment later (Spotlight on the Mac).
    palFilesTimer = setTimeout(async () => {
      let files = [];
      try { ({ files } = await api('GET', `/api/search/files?q=${encodeURIComponent(q)}`)); } catch { /* ignore */ }
      if (seq !== palSeq || !files.length) return;
      palItems = palItems.concat(files.map((f) => ({
        group: `Files on ${hostName}`, icon: f.isDir ? I_DIR : I_FILE, title: highlight(f.name, q), raw: true,
        sub: f.dir, meta: f.isDir ? '' : fmtSize(f.size),
        download: f.isDir ? null : `/api/files/download?path=${encodeURIComponent(f.path)}`,
        run: () => askAboutFile(f),
      })));
      renderPalette(q);
    }, 220);
  }

  /** Start a new chat about a file: pick its project when it's inside one, and reference it in the box. */
  function askAboutFile(f) {
    openConversation(null);
    tab = 'chat'; renderView();
    const project = S.projects.filter((p) => f.path === p.path || f.path.startsWith(p.path + '/')).sort((a, b) => b.path.length - a.path.length)[0];
    if (project) { sel.project = project.path; renderComposerControls(); }
    input.value = `${f.isDir ? 'In the folder' : 'About the file'} ${f.path}: `;
    input.dispatchEvent(new Event('input'));
    setTimeout(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, 80);
  }

  function openPalette(q = '', focus = null) {
    palFocus = focus;
    pal.hidden = false;
    document.body.classList.add('modal-open');
    palInput.value = q;
    palInput.placeholder = focus === 'chats' ? 'Search all chats…' : focus === 'automations' ? 'Search automations…' : 'Search chats, messages, automations, files…';
    palActive = 0;
    updatePalette();
    setTimeout(() => palInput.focus(), 30);
  }
  function closePalette() {
    if (pal.hidden) return;
    pal.hidden = true;
    palInput.blur();
    document.body.classList.remove('modal-open');
  }
  palInput.addEventListener('input', () => { palFocus = palInput.value ? null : palFocus; clearTimeout(palTimer); palTimer = setTimeout(updatePalette, 120); });
  palInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); palActive = Math.min(palItems.length - 1, palActive + 1); markActive(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); palActive = Math.max(0, palActive - 1); markActive(); }
    else if (e.key === 'Enter') { e.preventDefault(); runItem(palActive); }
    else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
  });
  $('#palClose').onclick = closePalette;
  pal.addEventListener('click', (e) => { if (e.target === pal) closePalette(); });
  $('#searchBtn').onclick = () => { closeDrawer(); openPalette(); };
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      pal.hidden ? openPalette() : closePalette();
    }
  });

  /* ---------- Push notifications ---------- */
  const pushSwitch = $('#pushSwitch'), pushHint = $('#pushHint');
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  let swReg = null;
  const showPushHint = (t) => { pushHint.hidden = !t; pushHint.textContent = t ?? ''; };
  const b64ToBytes = (b64) => {
    const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  };
  async function initPush() {
    if ('serviceWorker' in navigator) {
      swReg = await navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => null);
      navigator.serviceWorker.addEventListener('message', (e) => {
        if (e.data?.type !== 'open') return;
        const id = (String(e.data.url).match(/c=([\w-]+)/) || [])[1];
        if (id) { openConversation(id); tab = 'chat'; renderView(); }
      });
    }
    const supported = swReg && 'PushManager' in window && 'Notification' in window;
    if (!supported) {
      pushSwitch.disabled = true;
      return showPushHint(isIOS && !standalone
        ? 'On iPhone, notifications need the app: Share → Add to Home Screen, then open omnibots from there.'
        : 'This browser can’t show notifications.');
    }
    try {
      const [sub, status] = await Promise.all([swReg.pushManager.getSubscription(), api('GET', '/api/push')]);
      pushSwitch.checked = !!sub && status.enabled;
      if (Notification.permission === 'denied') showPushHint('Notifications are blocked for omnibots. Allow them in this browser’s settings.');
    } catch { /* stays off */ }
  }
  pushSwitch.onchange = async () => {
    pushSwitch.disabled = true;
    showPushHint(null);
    try {
      if (pushSwitch.checked) {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') throw new Error('Notifications weren’t allowed, so they stay off.');
        const { publicKey } = await api('GET', '/api/push');
        const sub = (await swReg.pushManager.getSubscription())
          ?? (await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) }));
        await api('POST', '/api/push/subscribe', { subscription: sub.toJSON() });
        const r = await api('POST', '/api/push/test');
        showPushHint(r.sent ? 'On. A test notification is on its way. You’ll get one when an agent needs your OK or finishes, unless omnibots is open on this device.' : 'On, but the test notification didn’t send. Try turning it off and on again.');
      } else {
        const sub = await swReg.pushManager.getSubscription();
        if (sub) { await api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
      }
    } catch (e) {
      pushSwitch.checked = false;
      showPushHint(e.message);
    }
    pushSwitch.disabled = false;
  };
  initPush();

  /* ---------- New version available ---------- */
  const loadedVersion = document.querySelector('meta[name="omnibots-version"]')?.content;
  function checkVersion(v) {
    if (!v || !loadedVersion || loadedVersion.startsWith('__')) return;
    const newer = v !== loadedVersion;
    $('#updateBtn').hidden = !newer;    // desktop: small pill at the top
    $('#mUpdateBtn').hidden = !newer;   // phone: icon next to +
  }
  for (const id of ['#updateBtn', '#mUpdateBtn']) $(id).onclick = () => { $(id).disabled = true; location.reload(); };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') fetch('/api/version', { cache: 'no-store' }).then((r) => r.json()).then((d) => checkVersion(d.version)).catch(() => {});
  });

  /* ---------- Connection ---------- */
  let ws = null, retry = 0, retryTimer = null, pingTimer = null, everConnected = false;

  function setConn(state, detail) {
    $$('[data-conn-dot]').forEach((d) => { d.classList.toggle('on', state === 'online'); d.classList.toggle('warn', state === 'offline'); });
    $('#liveTag').classList.toggle('on', state === 'online');
    $('#connText').textContent = state === 'online' ? `Online · ${detail ?? '…'}` : state === 'offline' ? 'Reconnecting…' : 'Connecting…';
    document.body.classList.toggle('offline', state === 'offline' && everConnected);
  }

  function connect() {
    clearTimeout(retryTimer);
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    setConn(everConnected ? 'offline' : 'connecting');
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);

    ws.onopen = () => {
      retry = 0;
      const reconnected = everConnected;
      everConnected = true;
      setConn('online');
      const ping = () => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: 'ping', t: performance.now() }));
      ping();
      sendVisibility();
      clearInterval(pingTimer);
      pingTimer = setInterval(ping, 5000);
      if (reconnected && S.current) openConversation(S.current, { replace: true }); // catch up on anything missed
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      switch (msg.type) {
        case 'hello': {
          const d = msg.data;
          renderHost(d.host);
          refreshMachines(); // also catches up after a reconnect
          renderAgentsInstalled(d.agents);
          activity.innerHTML = '';
          d.events.forEach(addEvent);
          renderSessions(d.sessions);
          renderMetrics(d.metrics);
          S.convs = new Map(d.conversations.map((c) => [c.id, c]));
          S.running = d.running;
          renderConvList();
          renderRunning();
          renderHeader();
          renderComputer(d.computer);
          renderAutomations(d.automations);
          checkVersion(d.version);
          break;
        }
        case 'metrics': renderMetrics(msg.data); break;
        case 'event': addEvent(msg.data); break;
        case 'sessions': renderSessions(msg.sessions); break;
        case 'conversation': onConversation(msg.data, msg.running); break;
        case 'item': onItem(msg.data); break;
        case 'delta': onDelta(msg.data); break;
        case 'shot': renderComputer({ lastShot: msg.data }); break;
        case 'computer': renderComputer(msg.data); break;
        case 'automations': renderAutomations(msg.data); break;
        case 'machines': M?.setList(msg.data); renderMachine(); break;
        case 'pong': {
          const rtt = Math.round(performance.now() - msg.t);
          $('#rtt').textContent = rtt + ' ms';
          setConn('online', rtt + ' ms');
          break;
        }
      }
    };

    ws.onclose = async (ev) => {
      clearInterval(pingTimer);
      if (ev.code === 4401) return (location.href = '/login');
      try {
        const s = await fetch('/api/status', { cache: 'no-store' }).then((r) => r.json());
        if (!s.authed) return (location.href = '/login');
      } catch { /* host unreachable: keep retrying */ }
      setConn('offline');
      const delay = Math.min(15000, 1000 * 2 ** retry++) * (0.75 + Math.random() * 0.5);
      retryTimer = setTimeout(connect, delay);
    };
  }

  // Tell the host whether this device is looking at omnibots, so it only pushes where you aren't.
  function sendVisibility() {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'visibility', visible: document.visibilityState === 'visible' }));
  }
  document.addEventListener('visibilitychange', () => {
    sendVisibility();
    if (document.visibilityState === 'visible') { retry = 0; connect(); }
  });
  window.addEventListener('online', () => { retry = 0; connect(); });

  /* ---------- Boot ---------- */
  loadAgentsAndProjects().then(() => openConversation(parseHash(), { replace: true }));
  connect();
})();
