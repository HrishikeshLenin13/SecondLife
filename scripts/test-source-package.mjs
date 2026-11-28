// The package job installs the tarball in an empty directory before invoking this test.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const origin = 'http://127.0.0.1:4821';
const cli = spawn('./node_modules/.bin/secondlife', ['--lan', '--port', '4821'], { stdio: ['ignore', 'pipe', 'inherit'] });
const done = once(cli, 'exit');
let output = '';
cli.stdout.on('data', chunk => { output += chunk; });
try {
  for (let attempt = 0; attempt < 100 && cli.exitCode === null && !output.includes('/host'); attempt++) {
    await delay(100);
  }
  assert.ok(output.includes('/host'), 'Installed CLI must announce its listening address');
  const response = await fetch(origin + '/api/host/session', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 201);
  assert.ok((await response.json()).invite);
} finally {
  cli.kill('SIGTERM');
  const [code] = await done;
  assert.equal(code, 0);
}
