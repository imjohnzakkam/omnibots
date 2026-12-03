// One-command host setup:  omnibots setup        (guided; asks before each change)
//                          omnibots setup --check (checks only; changes nothing)
// Checks the Mac, sets the passcode, installs the background service, publishes omnibots on
// the tailnet and prints a QR code for the phone. Safe to run again at any time.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT, PORT } from '../config.ts';
import { hasPasscode, setPasscode, listSessions, deleteSession } from '../auth.ts';
import { logEvent } from '../db.ts';
import { askNewPasscode, closePrompt, confirm } from './prompt.ts';
import {
  formatCheck, runChecks, findTailscale, tailscaleDnsName, tailnetUrl, serveCommand, serveIsConfigured, run, serverResponds,
} from './checks.ts';

const checkOnly = process.argv.includes('--check');
const step = (n: number, title: string) => console.log(`\n${n}. ${title}`);

console.log(checkOnly ? 'omnibots doctor' : 'omnibots setup');
console.log('\nChecking this Mac…');
const checks = await runChecks();
for (const c of checks) console.log(formatCheck(c));
const failed = checks.filter((c) => c.status === 'fail');

if (checkOnly) {
  console.log(failed.length
    ? `\n${failed.length} problem${failed.length === 1 ? '' : 's'} to fix before omnibots can run. Follow the → steps above.`
    : '\nReady. Nothing blocks omnibots on this Mac.');
  process.exit(failed.length ? 1 : 0);
}
if (failed.length) {
  console.log('\nFix the ✗ items above, then run `omnibots setup` again.');
  process.exit(1);
}

try {
  // 1. Passcode
  step(1, 'Passcode');
  if (hasPasscode() && (await confirm('  A passcode is already set. Keep it?'))) {
    console.log('  Kept.');
  } else {
    let passcode: string | null = null;
    for (let i = 0; i < 3 && !passcode; i++) passcode = await askNewPasscode();
    if (!passcode) throw new Error('No passcode set. Nothing was changed.');
    await setPasscode(passcode);
    const sessions = listSessions();
    for (const s of sessions) deleteSession(s.id);
    logEvent('security', `Passcode set by omnibots setup; ${sessions.length} device(s) signed out`);
    console.log('  Saved.');
  }

  // 2. Background service
  step(2, 'Background service');
  const running = await serverResponds();
  if (await confirm(running ? '  omnibots is running. Reinstall and restart the service?' : '  Install omnibots as a background service (starts at login)?', !running)) {
    const r = spawnSync(join(ROOT, 'scripts/install-launchd.sh'), { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('The service didn’t start. The log is at ~/.omnibots/logs/server.log');
  } else if (!running) {
    console.log('  Skipped. Start it later with `omnibots start`.');
  }

  // 3. Tailscale
  step(3, 'Reach it from your phone');
  const ts = await findTailscale();
  const dns = ts ? await tailscaleDnsName(ts) : null;
  if (!ts || !dns) {
    console.log(`  Tailscale is ${ts ? 'not connected' : 'not installed'}, so omnibots is only reachable at http://127.0.0.1:${PORT}.`);
    console.log('  Install Tailscale (tailscale.com/download), sign in, then run `omnibots setup` again.');
  } else {
    const url = tailnetUrl(dns);
    let serving = serveIsConfigured((await run(ts, ['serve', 'status'], 5_000)).stdout);
    if (!serving) {
      console.log('  This publishes omnibots to your own Tailscale devices only (not the internet):');
      console.log(`    ${serveCommand()}`);
      if (await confirm('  Run it now?')) {
        const r = spawnSync(ts, ['serve', '--bg', '--https=8443', String(PORT)], { stdio: 'inherit' });
        serving = r.status === 0;
        if (!serving) console.log('  That didn’t work. Run the command above yourself. It may need HTTPS turned on for your tailnet in the Tailscale admin console.');
      }
      if (!serving) console.log(`  Once it's published, open ${url} on your phone, or run \`omnibots setup\` again for a QR code.`);
    }
    if (serving) {
      console.log(`\n  Open this on your phone (with Tailscale connected):\n\n    ${url}\n`);
      try {
        const qr = (await import('qrcode-terminal')).default;
        qr.generate(url, { small: true }, (s) => console.log(s.replace(/^/gm, '    ')));
      } catch {
        // QR is a convenience; the address above is enough.
      }
    }
  }

  // 4. Next steps
  step(4, 'Next');
  console.log('  • iPhone: open the address in Safari → Share → Add to Home Screen, then turn on Notifications in the app.');
  console.log('  • Android: open it in Chrome → ⋮ → Install app.');
  console.log('  • Computer use (optional): System Settings → Privacy & Security → under Screen Recording and');
  console.log(`    Accessibility, allow ${process.execPath}, then \`omnibots restart\`.`);
  console.log('  • Check everything any time with `omnibots doctor`.');
} catch (err) {
  console.error(`\n${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  closePrompt();
}
