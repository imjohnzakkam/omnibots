// Omni as a floating 3D figure (three.js r160, vendored; the page CSP allows only 'self').
//
//   import { mountOmni } from '/assets/omni3d.js';
//   const omni = mountOmni(el, { state: 'idle', face: 'cue', offsetX: 0, interactive: true });
//   omni.setState('working'); omni.destroy();
//
// The container needs a size of its own (the canvas is positioned absolutely inside it) and
// supplies the backdrop: the canvas is transparent. Falls back to the flat SVG mark when
// WebGL is unavailable or the context is lost. With prefers-reduced-motion the figure holds a
// still pose, renders only when something changes, and ignores the pointer.
import * as THREE from './vendor/three.module.min.js';

const STATES = ['idle', 'working', 'needs', 'done', 'problem', 'stopped'];
const normState = (s) => (STATES.includes(s) ? s : 'idle');

/* Flat marks on the 16-unit grid (same data as window.Omni.mark) */
const rr = (x, y, w, h, r) => `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
const D = {
  cue: { body: ['M5 2h6.1L14 4.9V11a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3Z'], eyes: [[5, 6, 2, 3.5], [9, 6, 2, 3.5]], cut: true },
  relay: { body: ['M2 8h2v1a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2V8h2v1.4a4.1 4.1 0 0 1-4.1 4.1H6.1A4.1 4.1 0 0 1 2 9.4Z'], eyes: [[5, 3.5, 2, 4], [9, 3.5, 2, 4]] },
  frame: { body: ['M4.8 2.5H6v2H4.8a.8.8 0 0 0-.8.8v5.4c0 .442.358.8.8.8H6v2H4.8A2.8 2.8 0 0 1 2 10.7V5.3a2.8 2.8 0 0 1 2.8-2.8Z', 'M11.2 2.5H10v2h1.2c.442 0 .8.358.8.8v5.4a.8.8 0 0 1-.8.8H10v2h1.2a2.8 2.8 0 0 0 2.8-2.8V5.3a2.8 2.8 0 0 0-2.8-2.8Z'], eyes: [[5.7, 6.2, 1.6, 3.6], [8.7, 6.2, 1.6, 3.6]] },
};
const normFace = (f) => (D[f] ? f : 'cue');

function flatSVG(state, face) {
  const O = globalThis.Omni;
  if (O && typeof O.svg === 'function') return O.svg(state, { face });
  const f = D[face];
  return `<svg class="omni-glyph" data-state="${state}" data-face="${face}" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path${f.cut ? ' fill-rule="evenodd"' : ''} d="${f.body.join('')}${f.eyes.map((e) => rr(...e, 0.55)).join('')}"/></svg>`;
}

const noop = { mode: 'none', setState() {}, setFace() {}, destroy() {} };

/** Mounts the flat mark, centred in the container. */
function mountFlat(container, o) {
  const el = document.createElement('div');
  el.className = 'omni3d-flat';
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, { position: 'absolute', inset: '0', display: 'grid', placeItems: 'center', pointerEvents: 'none' });
  let state = o.state, face = o.face;
  const draw = () => {
    el.innerHTML = flatSVG(state, face);
    const svg = el.firstElementChild;
    if (svg) Object.assign(svg.style, { width: 'min(240px, 42%)', height: 'auto', maxHeight: '62%', position: 'relative', left: `${(o.offsetX || 0) * 100}%` });
  };
  draw();
  container.appendChild(el);
  return {
    mode: 'flat',
    setState(s) {
      state = normState(s);
      const svg = el.firstElementChild;
      if (svg) svg.setAttribute('data-state', state); // keeps CSS state animations running smoothly
    },
    setFace(f) { face = normFace(f); draw(); },
    destroy() { el.remove(); },
  };
}

/**
 * @param {Element} container
 * @param {{state?: string, face?: 'cue'|'relay'|'frame', offsetX?: number, interactive?: boolean}} [opts]
 *   offsetX: horizontal offset of the figure as a fraction of the visible width (-0.5..0.5).
 * @returns {{mode: '3d'|'flat'|'none', setState(s: string): void, setFace(f: string): void, destroy(): void}}
 */
export function mountOmni(container, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') return noop;
  const o = {
    state: normState(opts.state),
    face: normFace(opts.face),
    offsetX: Number.isFinite(opts.offsetX) ? opts.offsetX : 0,
    interactive: opts.interactive !== false,
  };
  const pos = getComputedStyle(container).position;
  const restorePos = pos === 'static' || pos === '' ? container.style.position : null;
  if (restorePos !== null) container.style.position = 'relative';
  const restore = () => { if (restorePos !== null) container.style.position = restorePos; };

  let ctl = null, renderer = null;
  try { renderer = makeRenderer(); } catch { renderer = null; }
  if (renderer) {
    try { ctl = mount3D(container, o, renderer); } catch {
      ctl = null;
      try { renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); } catch {}
    }
  }
  if (!ctl) ctl = mountFlat(container, o);
  const destroy = ctl.destroy;
  ctl.destroy = () => { destroy(); restore(); };
  return ctl;
}

function makeRenderer() {
  const canvas = document.createElement('canvas');
  const attrs = { alpha: true, antialias: true, depth: true, stencil: false, premultipliedAlpha: true, powerPreference: 'default' };
  // Get the context ourselves, so a machine without WebGL takes the quiet fallback instead of
  // three.js logging a console error.
  const context = canvas.getContext('webgl2', attrs) || canvas.getContext('webgl', attrs);
  if (!context) return null;
  return new THREE.WebGLRenderer({ canvas, context, ...attrs });
}

function mount3D(container, o, renderer) {
  const T = THREE;
  const disposables = [];
  const keep = (x) => (disposables.push(x), x);
  let destroyed = false, flat = null;
  let state = o.state, face = o.face;

  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 0);
  const cvs = renderer.domElement;
  cvs.setAttribute('aria-hidden', 'true');
  Object.assign(cvs.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', display: 'block' });
  if (o.interactive) Object.assign(cvs.style, { touchAction: 'pan-y', cursor: 'grab' });
  else cvs.style.pointerEvents = 'none';

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(26, 1, 1, 400);

  /* Studio environment: a dim room with softboxes, baked into reflections, then thrown away */
  {
    const env = new T.Scene();
    const junk = [];
    const add = (geo, color, side) => { const mat = new T.MeshBasicMaterial({ color, side }); junk.push(geo, mat); const m = new T.Mesh(geo, mat); env.add(m); return m; };
    add(new T.BoxGeometry(60, 60, 60), new T.Color(0.22, 0.22, 0.22), T.BackSide);
    const box = (w, h, x, y, z, s, ry = 0, rx = 0) => { const m = add(new T.PlaneGeometry(w, h), new T.Color(s, s, s), T.DoubleSide); m.position.set(x, y, z); m.rotation.set(rx, ry, 0); };
    box(30, 20, 0, 28, 6, 3.2, 0, Math.PI / 2);
    box(10, 34, -28, 6, 10, 4.2, Math.PI / 2);
    box(6, 30, 26, 4, -14, 2.6, -Math.PI / 2.6);
    box(40, 10, 0, -4, 29, 0.9, Math.PI);
    const pm = new T.PMREMGenerator(renderer);
    const rt = pm.fromScene(env, 0.035);
    scene.environment = rt.texture;
    keep(rt);
    pm.dispose();
    junk.forEach((x) => x.dispose());
  }
  // r155+ uses physical light units: ×π keeps the r128 reference look.
  const key = new T.DirectionalLight(0xffffff, 1.1 * Math.PI); key.position.set(-14, 22, 18); scene.add(key);
  const rim = new T.DirectionalLight(0xffffff, 0.8 * Math.PI); rim.position.set(18, 8, -16); scene.add(rim);
  scene.add(new T.HemisphereLight(0xffffff, 0x8a8a86, 0.35 * Math.PI));

  const bodyMat = keep(new T.MeshPhysicalMaterial({ metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.28 }));
  const eyeMat = keep(new T.MeshPhysicalMaterial({ metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06 }));

  /* Outlines in the 16-unit grid of the flat marks */
  const arc = (p, cx, cy, r, a0, a1, n = 16) => { for (let i = 0; i <= n; i++) { const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180; p.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } return p; };
  const frameL = () => { const p = [[4.8, 2.5], [6, 2.5], [6, 4.5], [4.8, 4.5]]; arc(p, 4.8, 5.3, 0.8, 270, 180, 8); arc(p, 4.8, 10.7, 0.8, 180, 90, 8); p.push([6, 11.5], [6, 13.5]); arc(p, 4.8, 10.7, 2.8, 90, 180); arc(p, 4.8, 5.3, 2.8, 180, 270); return p; };
  const OUT = {
    cue: () => [((p) => { arc(p, 11, 11, 3, 0, 90); arc(p, 5, 11, 3, 90, 180); arc(p, 5, 5, 3, 180, 270); return p; })([[5, 2], [11.1, 2], [14, 4.9]])],
    relay: () => [((p) => { arc(p, 6, 9, 2, 180, 90); arc(p, 10, 9, 2, 90, 0); p.push([12, 8], [14, 8]); arc(p, 9.9, 9.4, 4.1, 0, 90); arc(p, 6.1, 9.4, 4.1, 90, 180); return p; })([[2, 8], [4, 8]])],
    frame: () => [frameL(), frameL().map(([x, y]) => [16 - x, y])],
  };
  const toShape = (pts) => {
    const v = [];
    pts.forEach(([x, y]) => { const q = new T.Vector2(x - 8, 8 - y); if (!v.length || v[v.length - 1].distanceTo(q) > 1e-3) v.push(q); });
    if (v[0].distanceTo(v[v.length - 1]) < 1e-3) v.pop();
    return new T.Shape(v);
  };
  const pill = (w, h, r) => { const x = w / 2 - r, y = h / 2 - r, p = []; arc(p, x, y, r, 0, 90, 8); arc(p, -x, y, r, 90, 180, 8); arc(p, -x, -y, r, 180, 270, 8); arc(p, x, -y, r, 270, 360, 8); return new T.Shape(p.map(([a, b]) => new T.Vector2(a, b)).filter((q, i, a) => i === 0 || q.distanceTo(a[i - 1]) > 1e-3)); };

  /* Smooth the bevel but keep hard corners crisp (ExtrudeGeometry is non-indexed) */
  const smooth = (g) => {
    const p = g.attributes.position, nor = g.attributes.normal, acc = new Map(), fn = [];
    const k = (i) => `${p.getX(i).toFixed(3)}|${p.getY(i).toFixed(3)}|${p.getZ(i).toFixed(3)}`;
    const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), ab = new T.Vector3();
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
      const n = new T.Vector3().subVectors(c, b).cross(ab.subVectors(a, b));
      for (let j = 0; j < 3; j++) { const id = k(i + j), s = acc.get(id); s ? s.add(n) : acc.set(id, n.clone()); }
      fn.push(n.normalize());
    }
    const v = new T.Vector3();
    for (let i = 0; i < p.count; i++) { const f = fn[(i / 3) | 0]; v.copy(acc.get(k(i))).normalize(); if (v.dot(f) < 0.77) v.copy(f); nor.setXYZ(i, v.x, v.y, v.z); }
    nor.needsUpdate = true;
    return g;
  };
  const extrude = (shape, depth, bev) => {
    const g = new T.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelOffset: -bev, bevelSegments: 10, curveSegments: 12 });
    g.translate(0, 0, -depth / 2);
    return keep(smooth(g));
  };

  /* One rig per face, built when first shown */
  const root = new T.Group();
  scene.add(root);
  const rigs = {};
  const rigFor = (k) => {
    if (rigs[k]) return rigs[k];
    const rig = new T.Group(), parts = { eyes: [], brackets: [] };
    OUT[k]().forEach((pts) => { const m = new T.Mesh(extrude(toShape(pts), 2, 0.55), bodyMat); rig.add(m); if (k === 'frame') parts.brackets.push(m); });
    D[k].eyes.forEach(([x, y, w, h]) => {
      const inset = k === 'cue';
      const m = new T.Mesh(inset ? extrude(pill(w * 0.92, h * 0.94, 0.5), 0.3, 0.12) : extrude(pill(w, h, 0.55), 1.2, 0.45), inset ? eyeMat : bodyMat);
      m.userData.base = new T.Vector3(x + w / 2 - 8, 8 - (y + h / 2), inset ? 1.36 : 0.62);
      m.position.copy(m.userData.base);
      rig.add(m);
      parts.eyes.push(m);
    });
    rig.position.y = k === 'relay' ? 0.5 : 0;
    rig.userData = parts;
    rig.visible = false;
    root.add(rig);
    return (rigs[k] = rig);
  };
  rigFor(face).visible = true;

  /* Soft contact shadow, or a light pool at night */
  const sc2 = document.createElement('canvas');
  sc2.width = sc2.height = 128;
  const g2 = sc2.getContext('2d');
  if (g2) {
    const gr = g2.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g2.fillStyle = gr; g2.fillRect(0, 0, 128, 128);
  }
  const shadowTex = keep(new T.CanvasTexture(sc2));
  const shadowMat = keep(new T.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, toneMapped: false }));
  const shadow = new T.Mesh(keep(new T.PlaneGeometry(17, 17)), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -9.6;
  scene.add(shadow);

  /* Theme follows the app (data-theme on <html>), else the system */
  const darkMQ = matchMedia('(prefers-color-scheme: dark)');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let shadowBase = 0.3;
  const isDark = () => { const t = document.documentElement.dataset.theme; return t === 'dark' || t === 'light' ? t === 'dark' : darkMQ.matches; };
  const theme = () => {
    const d = isDark();
    // ColorManagement is on: hex strings are sRGB and converted to linear for us.
    bodyMat.color.set(d ? '#ecebe7' : '#19191b'); bodyMat.roughness = d ? 0.36 : 0.42; bodyMat.envMapIntensity = d ? 1 : 0.75;
    eyeMat.color.set(d ? '#0d0d0f' : '#f4f4f1'); eyeMat.roughness = d ? 0.1 : 0.22; eyeMat.envMapIntensity = d ? 0.35 : 1;
    shadowMat.color.set(d ? '#ffffff' : '#000000'); shadowBase = d ? 0.07 : 0.3;
    kick();
  };
  const themeObs = new MutationObserver(theme);

  /* Size and framing */
  let W = 0, H = 0, offX = 0, visW = 1;
  const resize = () => {
    W = container.clientWidth; H = container.clientHeight;
    if (W < 2 || H < 2) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(W, H, false);
    const asp = W / H, dist = Math.max(54, 34 / asp);
    camera.aspect = asp;
    camera.position.set(0, 4, dist);
    camera.lookAt(0, -1.6, 0);
    camera.updateProjectionMatrix();
    visW = 2 * dist * Math.tan((13 * Math.PI) / 180) * asp;
    const room = Math.max(0, visW / 2 - 10);
    offX = Math.max(-room, Math.min(room, visW * o.offsetX));
    root.position.x = shadow.position.x = offX;
    kick();
  };
  const sizer = new ResizeObserver(resize);

  /* Pointer: look and drag */
  const ptr = { x: 0, y: 0 };
  let dragging = false, lastX = 0, spin = 0, spinVel = 0;
  const onMove = (e) => {
    if (reduce.matches || !running()) return;
    const r = cvs.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    const fx = r.left + r.width * (0.5 + offX / visW);
    ptr.x = Math.max(-1, Math.min(1, (e.clientX - fx) / (r.width * 0.45)));
    ptr.y = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height * 0.45)) / (r.height * 0.55)));
    if (dragging) { const dx = e.clientX - lastX; lastX = e.clientX; spin += dx * 0.012; spinVel = dx * 0.7; }
  };
  const onDown = (e) => {
    if (reduce.matches) return;
    dragging = true; lastX = e.clientX; spinVel = 0;
    try { cvs.setPointerCapture(e.pointerId); } catch {}
    cvs.style.cursor = 'grabbing';
  };
  const onUp = () => { dragging = false; if (o.interactive) cvs.style.cursor = 'grab'; };

  /* Face swap: sink and spin out, spring back in */
  let swap = null;

  /* Animation */
  const S = { sy: 1, dy: 0, lift: 0, brk: 0, gx: 0, gy: 0, l: 0, r: 0, look: 1, amp: 1 };
  const blinkAt = (t) => { const p = t % 4.8, one = (x) => (x > 0 && x < 0.18 ? Math.sin((x / 0.18) * Math.PI) : 0); return Math.max(one(p - 4.2), Math.floor(t / 4.8) % 3 === 2 ? one(p - 4.48) : 0); };
  const backOut = (p) => { const c = 1.9; return 1 + (c + 1) * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2); };
  let raf = 0, last = 0, t = 0, onScreen = true, settle = 0;
  const running = () => !destroyed && !flat && onScreen && !document.hidden && W >= 2 && H >= 2;
  // Continuous loop with motion; with reduced motion, a few frames per change, then idle.
  function kick() {
    if (raf || !running()) return;
    last = performance.now();
    settle = 2;
    raf = requestAnimationFrame(frame);
  }

  function frame(now) {
    raf = 0;
    if (!running()) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const still = reduce.matches;
    if (!still) t += dt;
    const damp = (k, target, rate) => { S[k] += (target - S[k]) * (still ? 1 : 1 - Math.exp(-rate * dt)); };

    let sc = 1, swapSpin = 0;
    if (swap) {
      if (still) {
        Object.entries(rigs).forEach(([k, r]) => { r.visible = k === swap.to; });
        swap = null;
      } else {
        const p = (now - swap.t0) / (swap.phase === 'out' ? 260 : 700);
        if (swap.phase === 'out') {
          sc = 1 - Math.min(1, p) ** 2; swapSpin = Math.min(1, p) * 1.4;
          if (p >= 1) { Object.entries(rigs).forEach(([k, r]) => { r.visible = k === swap.to; }); swap = { ...swap, phase: 'in', t0: now }; sc = 0; }
        } else { sc = p >= 1 ? 1 : Math.max(0, backOut(p)); swapSpin = (1 - Math.min(1, p)) * -1.1; if (p >= 1) swap = null; }
      }
    }
    const shown = swap && swap.phase === 'out' ? swap.from : face;
    const rig = rigs[shown] || rigFor(shown);

    const work = state === 'working', needs = state === 'needs', done = state === 'done', problem = state === 'problem', stopped = state === 'stopped';
    damp('sy', needs ? 1.2 : done ? 0.6 : problem ? 0.72 : stopped ? 0.12 : 1, 9);
    damp('dy', done ? -0.32 : problem ? -0.3 : stopped ? -0.2 : needs && shown === 'relay' ? 1.1 : 0, 8);
    damp('lift', needs && shown === 'cue' ? 0.8 : done ? -0.35 : problem ? -0.45 : stopped ? -0.6 : 0, 6);
    damp('brk', shown !== 'frame' ? 0 : needs ? 0.6 : done ? -0.5 : work && !still ? 0.28 * Math.sin(t * 2.3) : 0, 8);
    damp('look', needs ? 0.3 : stopped ? 0.15 : problem ? 0.6 : 1, 4);
    damp('amp', still ? 0 : stopped ? 0.25 : problem ? 0.6 : 1, 3);
    const track = work && shown !== 'relay' && !still ? 0.75 * Math.sin(t * 2.3) : 0;
    const px = still ? 0 : ptr.x, py = still ? 0 : ptr.y;
    damp('gx', px * 0.5 * S.look + track, 7);
    damp('gy', -py * 0.35 * S.look + (problem ? -0.25 : 0), 7);
    const step = (x) => (work && shown === 'relay' && !still ? 0.6 * Math.max(0, Math.sin(x)) : 0);
    damp('l', step(t * 3.7), 12); damp('r', step(t * 3.7 - 1), 12);

    const blink = (state === 'idle' || work) && !still ? blinkAt(t) : 0;
    rig.userData.eyes.forEach((m, i) => {
      const b = m.userData.base;
      m.position.x = b.x + S.gx * (shown === 'cue' ? 0.4 : 0.5);
      m.position.y = b.y + S.gy * 0.5 + S.dy + (i ? S.r : S.l);
      m.scale.y = Math.max(0.02, S.sy * (1 - 0.88 * blink));
    });
    rig.userData.brackets.forEach((m, i) => { m.position.x = S.gx * 0.16 + (i ? -S.brk : S.brk); });

    if (!dragging) {
      spin += spinVel * dt; spinVel *= Math.exp(-3 * dt);
      if (Math.abs(spinVel) < 0.6) { spin = Math.atan2(Math.sin(spin), Math.cos(spin)); spin *= still ? 0 : Math.exp(-2.2 * dt); }
    }
    const amp = S.amp;
    root.position.y = amp * 0.45 * Math.sin(t * 1.15) + S.lift;
    root.rotation.y = px * 0.5 * S.look + amp * S.look * (0.16 * Math.sin(t * 0.5) + (work ? 0.14 * Math.sin(t * 0.9) : 0)) + spin + swapSpin;
    root.rotation.x = py * 0.22 * S.look + amp * 0.05 * Math.sin(t * 0.7);
    root.rotation.z = amp * 0.025 * Math.sin(t * 0.6);
    root.scale.setScalar(Math.max(0.001, sc));
    const h = (root.position.y + 0.6) / 2;
    shadow.scale.setScalar((1 - h * 0.12) * Math.max(0.2, sc));
    shadowMat.opacity = Math.max(0, shadowBase * (1 - h * 0.22) * sc);

    renderer.render(scene, camera);
    if (!still || swap || --settle > 0) raf = requestAnimationFrame(frame);
  }

  const io = new IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; kick(); });
  const onVis = () => kick();
  const onReduce = () => { onUp(); kick(); };

  /* Context lost (GPU reset, too many contexts): swap to the flat mark for good */
  const onLost = () => {
    if (destroyed || flat) return;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    cvs.style.display = 'none';
    flat = mountFlat(container, { ...o, state, face });
  };

  container.appendChild(cvs);
  cvs.addEventListener('webglcontextlost', onLost);
  if (o.interactive) {
    addEventListener('pointermove', onMove, { passive: true });
    cvs.addEventListener('pointerdown', onDown);
    cvs.addEventListener('pointerup', onUp);
    cvs.addEventListener('pointercancel', onUp);
    cvs.addEventListener('lostpointercapture', onUp);
  }
  themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  darkMQ.addEventListener('change', theme);
  reduce.addEventListener('change', onReduce);
  document.addEventListener('visibilitychange', onVis);
  sizer.observe(container);
  io.observe(container);
  theme();
  resize();

  return {
    mode: '3d',
    setState(s) {
      state = normState(s);
      if (flat) flat.setState(state);
      kick();
    },
    setFace(f) {
      const k = normFace(f);
      if (k === face) return;
      if (flat) { face = k; flat.setFace(k); return; }
      rigFor(k);
      swap = { from: swap && swap.phase === 'out' ? swap.from : face, to: k, t0: performance.now(), phase: 'out' };
      face = k;
      kick();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      removeEventListener('pointermove', onMove);
      cvs.removeEventListener('webglcontextlost', onLost);
      cvs.removeEventListener('pointerdown', onDown);
      cvs.removeEventListener('pointerup', onUp);
      cvs.removeEventListener('pointercancel', onUp);
      cvs.removeEventListener('lostpointercapture', onUp);
      themeObs.disconnect();
      darkMQ.removeEventListener('change', theme);
      reduce.removeEventListener('change', onReduce);
      document.removeEventListener('visibilitychange', onVis);
      sizer.disconnect();
      io.disconnect();
      if (flat) flat.destroy();
      scene.environment = null;
      disposables.forEach((x) => { try { x.dispose(); } catch {} });
      try { renderer.dispose(); renderer.forceContextLoss(); } catch {}
      cvs.remove();
    },
  };
}
