(() => {
  'use strict';
  const form = document.getElementById('form');
  const input = document.getElementById('passcode');
  const error = document.getElementById('error');
  const submit = document.getElementById('submit');
  const stage = document.getElementById('stage');
  let lockTimer = null;

  /* ---------- Omni: the wordmark glyph and the 3D figure above the form ---------- */
  const Omni = window.Omni;
  const navMark = document.getElementById('navMark');
  if (Omni) navMark.innerHTML = Omni.svg('idle');
  const STAGE_LABEL = { idle: 'Omni, ready', problem: 'Omni, that passcode did not work', done: 'Omni, signed in' };
  // The 3D module (and three.js) only load on this page and the empty chat.
  const figure = Omni ? Omni.mount3d(stage, { state: 'idle', interactive: true }) : Promise.resolve(null);
  let resetTimer = null;
  function setOmni(state, holdMs) {
    clearTimeout(resetTimer);
    stage.setAttribute('aria-label', STAGE_LABEL[state] ?? STAGE_LABEL.idle);
    if (Omni) Omni.setState(navMark.firstElementChild, state);
    figure.then((c) => c?.setState(state));
    if (holdMs) resetTimer = setTimeout(() => setOmni('idle'), holdMs);
  }

  const minutes = (ms) => Math.max(1, Math.ceil(ms / 60000));
  let hostName = 'your Mac';
  const unreachable = () => `Can’t reach ${hostName}. Check that it’s awake and online.`;

  function lockFor(ms) {
    submit.disabled = true;
    input.disabled = true;
    error.textContent = `Too many wrong passcodes. Try again in ${minutes(ms)} min.`;
    clearTimeout(lockTimer);
    lockTimer = setTimeout(() => {
      submit.disabled = false;
      input.disabled = false;
      error.textContent = '';
      input.focus();
    }, ms);
  }

  fetch('/api/status', { cache: 'no-store' })
    .then((r) => r.json())
    .then((s) => {
      if (s.authed) return location.replace('/');
      if (s.host) {
        hostName = s.host;
        document.getElementById('sub').textContent = `Sign in to ${s.host}.`;
      }
      if (!s.setup) {
        document.getElementById('setupNote').hidden = false;
        input.hidden = true;
        submit.hidden = true;
      }
      if (s.lockedForMs > 0) lockFor(s.lockedForMs);
    })
    .catch(() => {
      error.textContent = unreachable();
      setOmni('problem');
    });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!input.value) return;
    submit.disabled = true;
    error.textContent = '';
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: input.value }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        // A short acknowledgement from Omni, then into the app.
        setOmni('done');
        setTimeout(() => location.replace('/'), 450);
        return;
      }
      setOmni('problem', 1800);
      if (res.status === 429) return lockFor(body.retryAfterMs || 60000);
      error.textContent = body.error === 'no_passcode' ? `No passcode is set on ${hostName} yet.` : 'Wrong passcode. Try again.';
      form.classList.remove('shake');
      void form.offsetWidth;
      form.classList.add('shake');
      input.select();
    } catch {
      error.textContent = unreachable();
      setOmni('problem', 1800);
    }
    submit.disabled = false;
  });
})();
