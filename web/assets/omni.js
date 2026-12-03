// Omni, the omnibots persona: the flat Cue mark as inline SVG, plus a lazy 3D figure.
// Classic script (no module). Pair with /assets/omni.css for the state animations.
//
//   el.innerHTML = Omni.svg('working', { size: 24, title: 'Omni, working' });
//   Omni.setState(el.querySelector('.omni-glyph'), 'done');
//   const omni = await Omni.mount3d(stageEl, { state: 'idle', offsetX: 0.2 });
(() => {
  const STATES = ['idle', 'working', 'needs', 'done', 'problem', 'stopped'];
  const rr = (x, y, w, h, r) => `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;

  // 16-unit grid. Eyes are [x, y, w, h] rounded rects (radius .55); Cue's eyes are cut out.
  const FACES = {
    cue: { body: 'M5 2h6.1L14 4.9V11a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3Z', eyes: [[5, 6, 2, 3.5], [9, 6, 2, 3.5]], cut: true },
    relay: { body: 'M2 8h2v1a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2V8h2v1.4a4.1 4.1 0 0 1-4.1 4.1H6.1A4.1 4.1 0 0 1 2 9.4Z', eyes: [[5, 3.5, 2, 4], [9, 3.5, 2, 4]] },
    frame: { body: 'M4.8 2.5H6v2H4.8a.8.8 0 0 0-.8.8v5.4c0 .442.358.8.8.8H6v2H4.8A2.8 2.8 0 0 1 2 10.7V5.3a2.8 2.8 0 0 1 2.8-2.8ZM11.2 2.5H10v2h1.2c.442 0 .8.358.8.8v5.4a.8.8 0 0 1-.8.8H10v2h1.2a2.8 2.8 0 0 0 2.8-2.8V5.3a2.8 2.8 0 0 0-2.8-2.8Z', eyes: [[5.7, 6.2, 1.6, 3.6], [8.7, 6.2, 1.6, 3.6]] },
  };
  const EYE_R = 0.55;
  const cue = FACES.cue;
  const mark = {
    viewBox: '0 0 16 16',
    body: cue.body,
    eyes: cue.eyes,
    eyeRadius: EYE_R,
    // Whole mark as one path; draw with fill-rule="evenodd" so the eyes are holes.
    d: cue.body + cue.eyes.map((e) => rr(...e, EYE_R)).join(''),
    faces: FACES,
  };

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const dim = (v) => (typeof v === 'number' ? `${v}` : esc(v));
  let uid = 0;

  /**
   * Inline SVG string of the flat mark. Colour is currentColor.
   * @param {string} [state] idle | working | needs | done | problem | stopped
   * @param {{size?: number|string, face?: 'cue'|'relay'|'frame', title?: string, className?: string}} [opts]
   */
  function svg(state = 'idle', opts = {}) {
    const st = STATES.includes(state) ? state : 'idle';
    const faceKey = FACES[opts.face] ? opts.face : 'cue';
    const f = FACES[faceKey];
    const size = opts.size != null ? ` width="${dim(opts.size)}" height="${dim(opts.size)}"` : '';
    const cls = `omni-glyph${opts.className ? ` ${esc(opts.className)}` : ''}`;
    const a11y = opts.title ? ` role="img" aria-label="${esc(opts.title)}"` : ' aria-hidden="true" focusable="false"';
    const title = opts.title ? `<title>${esc(opts.title)}</title>` : '';
    const eye = ([x, y, w, h], i) => `<rect class="omni-eye omni-eye-${i ? 'r' : 'l'}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${EYE_R}"/>`;
    let inner;
    if (f.cut) {
      // Cue: eyes are holes, so they live in a mask where CSS can still move them.
      const id = `omni-m${++uid}-${Math.random().toString(36).slice(2, 7)}`;
      inner = `<g class="omni-body"><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="16" height="16"><rect width="16" height="16" fill="#fff"/><g class="omni-gaze" fill="#000">${f.eyes.map(eye).join('')}</g></mask><path d="${f.body}" mask="url(#${id})"/></g>`;
    } else {
      inner = `<g class="omni-body"><path class="omni-shell" d="${f.body}"/><g class="omni-gaze">${f.eyes.map(eye).join('')}</g></g>`;
    }
    return `<svg class="${cls}" data-state="${st}" data-face="${faceKey}" viewBox="0 0 16 16"${size} fill="currentColor"${a11y}>${title}${inner}</svg>`;
  }

  /** Switch an existing glyph (or anything carrying data-state) to another state. */
  function setState(el, state) {
    if (el) el.setAttribute('data-state', STATES.includes(state) ? state : 'idle');
  }

  /** Flat stand-in with the same controller shape as the 3D one. */
  function flatController(container, opts) {
    const el = document.createElement('div');
    el.className = 'omni3d-flat';
    el.setAttribute('aria-hidden', 'true');
    Object.assign(el.style, { display: 'grid', placeItems: 'center', width: '100%', height: '100%', pointerEvents: 'none' });
    let face = opts.face;
    el.innerHTML = svg(opts.state, { face });
    Object.assign(el.firstElementChild.style, { width: 'min(240px, 42%)', height: 'auto', maxHeight: '62%' });
    container.appendChild(el);
    return {
      mode: 'flat',
      setState: (s) => setState(el.firstElementChild, s),
      setFace(f) { face = f; const s = el.firstElementChild.getAttribute('data-state'); el.innerHTML = svg(s, { face }); },
      destroy: () => el.remove(),
    };
  }

  /**
   * Mount the 3D figure in `container` (loads /assets/omni3d.js and three.js on first use).
   * Resolves to { mode, setState(s), setFace(f), destroy() }; never rejects. Falls back to the
   * flat mark if the module cannot load.
   */
  function mount3d(container, opts = {}) {
    return import('/assets/omni3d.js')
      .then((m) => m.mountOmni(container, opts))
      .catch(() => flatController(container, opts));
  }

  window.Omni = Object.freeze({ states: STATES.slice(), mark, svg, setState, mount3d });
})();
