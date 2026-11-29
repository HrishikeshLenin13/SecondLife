import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Broker } from '../src/broker.mjs';
import { createApp } from '../src/index.mjs';

const cli = fileURLToPath(new URL('../bin/secondlife.mjs', import.meta.url));
async function fixture(t) {
  const broker = new Broker();
  const server = createApp({ broker, addresses: [] });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  function pair() {
    const session = broker.create('dashboard');
    const viewer = broker.join(session.id, session.invite);
    broker.resolve(session.id, session.hostToken, true);
    return { ...session, ...viewer, cards: () => broker.status(session.id, viewer.viewerToken).cards };
  }
  function run(args) {
    const child = spawn(process.execPath, [cli, 'track', ...args], { env: { ...process.env, SECONDLIFE_ORIGIN: origin, FIXTURE_SECRET: 'private-env-value' } });
    let stdout = '', stderr = '';
    child.stdout.on('data', b => { stdout += b; });
    child.stderr.on('data', b => { stderr += b; });
    const done = once(child, 'close').then(([code, signal]) => ({ stdout, stderr, code, signal }));
    t.after(() => { if (child.exitCode === null && !child.signalCode) child.kill(); });
    return { child, done, stdout: () => stdout };
  }
  return { broker, pair, run };
}
async function waitFor(check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await delay(25);
  }
  assert.fail('Timed out waiting for child');
}

test('the CLI runs a literal interactive command and publishes only task metadata', async t => {
  const { pair, run } = await fixture(t);
  const a = pair();
  const arg = 'private-argument $() & example';
  const script = 'console.log("ready"); process.stdin.once("data", data => { console.log(process.argv[1], data.toString().trim()); console.error(process.env.FIXTURE_SECRET); });';
  const p = run(['--title', 'Branchcade tests', '--', process.execPath, '-e', script, arg]);
  await waitFor(() => p.stdout().includes('ready'));
  const [running] = a.cards();
  assert.equal(running.state, 'running');
  assert.ok(running.taskId);
  p.child.stdin.end('private-input\n');
  const result = await p.done;
  assert.equal(result.code, 0);
  assert.ok(result.stdout.includes(arg + ' private-input'));
  assert.ok(result.stderr.includes('private-env-value'));
  const [final] = a.cards();
  assert.equal(final.taskId, running.taskId);
  assert.equal(final.state, 'done');
  assert.match(final.detail, /Exit 0/);
  assert.doesNotMatch(JSON.stringify([running, final]), /private-|console|process\.env/);
});

test('failed and missing programs preserve their exit status and same-name jobs stay separate', async t => {
  const { pair, run } = await fixture(t);
  const a = pair();
  const [failed, missing] = await Promise.all([
    run(['--title', 'Build', '--', process.execPath, '-e', 'process.exit(7)']).done,
    run(['--title', 'Build', '--', 'secondlife-nonexistent-program-for-test']).done,
  ]);
  assert.equal(failed.code, 7);
  assert.equal(missing.code, 127);
  assert.deepEqual(a.cards().map(c => c.state), ['blocked', 'blocked']);
  assert.equal(new Set(a.cards().map(c => c.taskId)).size, 2);
});

test('unavailable or ambiguous dashboards never prevent execution or reroute a job', async t => {
  const { broker, pair, run } = await fixture(t);
  const args = ['--', process.execPath, '-e', 'console.log("ran once")'];
  const offline = await run(args).done;
  assert.equal(offline.code, 0); assert.equal(offline.stdout.trim(), 'ran once');
  assert.match(offline.stderr, /tracking unavailable/i);
  const a = pair(), b = pair();
  const ambiguous = await run(args).done;
  assert.match(ambiguous.stderr, /session ID/i); assert.equal(ambiguous.stdout.trim(), 'ran once');
  const p = run(['--session', a.id, '--', process.execPath, '-e', 'console.log("ready"); process.stdin.resume()']);
  await waitFor(() => p.stdout().includes('ready'));
  assert.equal(a.cards().length, 1);
  broker.close(a.id, a.viewerToken);
  p.child.stdin.end();
  const ended = await p.done;
  assert.equal(ended.code, 0);
  assert.match(ended.stderr, /could not deliver/i);
  assert.deepEqual(b.cards(), []);
});

test('npm runs from its normal executable name', async t => {
  const { pair, run } = await fixture(t);
  const a = pair();
  const result = await run(['--', 'npm', '--version']).done;
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /\d+\.\d+\.\d+/);
  assert.equal(a.cards()[0].state, 'done');
});

test('termination reaches the tracked process and is visible on the dashboard', { skip: process.platform === 'win32' }, async t => {
  const { pair, run } = await fixture(t);
  const a = pair();
  const p = run(['--', process.execPath, '-e', 'console.log("ready"); setInterval(() => {}, 500)']);
  await waitFor(() => p.stdout().includes('ready'));
  p.child.kill('SIGTERM');
  assert.equal((await p.done).code, 143);
  assert.match(a.cards()[0].detail, /SIGTERM/);
  assert.equal(a.cards()[0].state, 'blocked');
});
