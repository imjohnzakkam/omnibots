// Sets (or replaces) the omnibots passcode. Run on the host Mac:  omnibots passcode
// Replacing the passcode also signs out every device.
import { setPasscode, listSessions, deleteSession } from '../auth.ts';
import { logEvent } from '../db.ts';
import { askNewPasscode, closePrompt } from './prompt.ts';

const passcode = await askNewPasscode();
closePrompt();
if (!passcode) process.exit(1);

await setPasscode(passcode);
const sessions = listSessions();
for (const s of sessions) deleteSession(s.id);
logEvent('security', `Passcode changed on the host; ${sessions.length} device(s) signed out`);
console.log(`Passcode saved.${sessions.length ? ` Signed out ${sessions.length} device${sessions.length === 1 ? '' : 's'}; sign in again with the new passcode.` : ''}`);
