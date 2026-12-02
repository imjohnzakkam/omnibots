// Small terminal prompts for the host CLIs (setup, passcode). No dependencies.
import { createInterface, type Interface } from 'node:readline';
import { Writable } from 'node:stream';

let muted = false;
let rl: Interface | null = null;

function reader(): Interface {
  if (!rl) {
    const out = new Writable({
      write(chunk, _enc, cb) {
        if (!muted) process.stdout.write(chunk);
        cb();
      },
    });
    rl = createInterface({ input: process.stdin, output: out, terminal: true });
  }
  return rl;
}

/** Asks a question and returns the trimmed answer. */
export function ask(question: string): Promise<string> {
  const r = reader(); // create it first: it puts the terminal in raw mode before the question shows
  return new Promise((resolve) => {
    process.stdout.write(question);
    r.question('', (answer) => resolve(answer.trim()));
  });
}

/** Asks for a secret without echoing it. */
export function askHidden(question: string): Promise<string> {
  const r = reader();
  return new Promise((resolve) => {
    process.stdout.write(question);
    muted = true;
    r.question('', (answer) => {
      muted = false;
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

/** Yes/no question; an empty answer takes the default. */
export async function confirm(question: string, defaultYes = true): Promise<boolean> {
  const answer = (await ask(`${question} ${defaultYes ? '[Y/n]' : '[y/N]'} `)).toLowerCase();
  if (!answer) return defaultYes;
  return answer === 'y' || answer === 'yes';
}

/** Asks for a new passcode twice. Returns null (after printing why) if it is too short or the entries differ. */
export async function askNewPasscode(): Promise<string | null> {
  const first = await askHidden('New omnibots passcode (min 8 characters): ');
  if (first.length < 8) {
    console.error('Too short. Use at least 8 characters.');
    return null;
  }
  const second = await askHidden('Repeat it: ');
  if (first !== second) {
    console.error('The two entries did not match. Nothing was changed.');
    return null;
  }
  return first;
}

export function closePrompt(): void {
  rl?.close();
  rl = null;
}
