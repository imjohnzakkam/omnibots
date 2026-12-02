// Sets (or replaces) the omnibots passcode. Run on the host Mac:  npm run passcode
// Replacing the passcode also signs out every device.
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { setPasscode, listSessions, deleteSession } from '../auth.ts';
import { logEvent } from '../db.ts';

let muted = false;
const out = new Writable({
  write(chunk, _enc, cb) {
    if (!muted) process.stdout.write(chunk);
    cb();
  },
});
const rl = createInterface({ input: process.stdin, output: out, terminal: true });

function ask(question: string): Promise<string> {
  return new Promise((resolve) => {
    process.stdout.write(question);
    muted = true;
    rl.question('', (answer) => {
      muted = false;
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

const first = await ask('New omnibots passcode (min 8 characters): ');
if (first.length < 8) {
  console.error('Too short. Use at least 8 characters.');
  process.exit(1);
}
const second = await ask('Repeat it: ');
rl.close();
if (first !== second) {
  console.error('The two entries did not match. Nothing was changed.');
  process.exit(1);
}

await setPasscode(first);
const sessions = listSessions();
for (const s of sessions) deleteSession(s.id);
logEvent('security', `Passcode changed on the host; ${sessions.length} device(s) signed out`);
console.log(`Passcode saved.${sessions.length ? ` Signed out ${sessions.length} device(s).` : ''}`);
