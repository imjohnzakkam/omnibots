(() => {
  'use strict';
  const form = document.getElementById('form');
  const input = document.getElementById('passcode');
  const error = document.getElementById('error');
  const submit = document.getElementById('submit');
  let lockTimer = null;

  const minutes = (ms) => Math.max(1, Math.ceil(ms / 60000));

  function lockFor(ms) {
    submit.disabled = true;
    input.disabled = true;
    error.textContent = `Too many attempts. Try again in ${minutes(ms)} min.`;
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
      if (s.host) document.getElementById('sub').textContent = `Sign in to ${s.host}.`;
      if (!s.setup) {
        document.getElementById('setupNote').hidden = false;
        input.hidden = true;
        submit.hidden = true;
      }
      if (s.lockedForMs > 0) lockFor(s.lockedForMs);
    })
    .catch(() => (error.textContent = 'Cannot reach your Mac. Is it awake and online?'));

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
      if (res.ok) return location.replace('/');
      if (res.status === 429) return lockFor(body.retryAfterMs || 60000);
      error.textContent = body.error === 'no_passcode' ? 'No passcode set on the host yet.' : 'Wrong passcode.';
      form.classList.remove('shake');
      void form.offsetWidth;
      form.classList.add('shake');
      input.select();
    } catch {
      error.textContent = 'Cannot reach your Mac. Is it awake and online?';
    }
    submit.disabled = false;
  });
})();
