import './helpers.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { versionAtLeast, tailnetUrl, serveCommand, serveIsConfigured, parseClaudeAuth } from '../server/cli/checks.ts';

test('versionAtLeast compares Node versions', () => {
  assert.equal(versionAtLeast('v22.18.0', '22.18.0'), true);
  assert.equal(versionAtLeast('v22.23.1', '22.18.0'), true);
  assert.equal(versionAtLeast('v24.0.0', '22.18.0'), true);
  assert.equal(versionAtLeast('v22.17.9', '22.18.0'), false);
  assert.equal(versionAtLeast('v20.19.0', '22.18.0'), false);
});

test('tailnetUrl strips the trailing dot from the DNS name', () => {
  assert.equal(tailnetUrl('mac.tail1234.ts.net.'), 'https://mac.tail1234.ts.net:8443');
  assert.equal(serveCommand(4317), 'tailscale serve --bg --https=8443 4317');
});

test('serveIsConfigured reads tailscale serve status', () => {
  const on = 'https://mac.tail1234.ts.net:8443 (tailnet only)\n|-- / proxy http://127.0.0.1:4317\n';
  assert.equal(serveIsConfigured(on, 4317), true);
  assert.equal(serveIsConfigured(on, 4318), false);
  assert.equal(serveIsConfigured('No serve config', 4317), false);
  const other = 'https://mac.tail1234.ts.net (tailnet only)\n|-- / proxy http://127.0.0.1:4317\n';
  assert.equal(serveIsConfigured(other, 4317), false);
});

test('parseClaudeAuth tolerates bad output', () => {
  assert.deepEqual(parseClaudeAuth('{"loggedIn":true,"authMethod":"claude.ai"}'), { loggedIn: true, method: 'claude.ai' });
  assert.deepEqual(parseClaudeAuth('not json'), { loggedIn: false, method: 'unknown' });
});
