// The package job installs the tarball in an empty directory before invoking this test.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const origin = 'http://127.0.0.1:4821';
const executable = './node_modules/.bin/secondlife';
const cli = spawn(executable, ['--lan', '--port', '4821'], { stdio: ['ignore', 'pipe', 'inherit'] });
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
  const post = async (path, data, token) => {
    const res = await fetch(origin + path, {
      method: 'POST', headers: { origin, 'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(data), signal: AbortSignal.timeout(5000),
    });
    assert.ok(res.ok, path + ' returned ' + res.status);
    return res.json();
  };
  const paired = await post('/api/host/session', { capability: 'dashboard' });
  const sessionPath = '/api/session/' + paired.id;
  const viewer = await post(sessionPath + '/join', { invite: paired.invite });
  await post(sessionPath + '/resolve', { approved: true }, paired.hostToken);
  await promisify(execFile)(executable, ['track', '--title', 'Packaged check', '--', process.execPath, '-e', 'process.exit(0)'], {
    timeout: 12000, env: { ...process.env, SECONDLIFE_ORIGIN: origin },
  });
  const status = await fetch(origin + sessionPath + '/status', {
    headers: { authorization: 'Bearer ' + viewer.viewerToken }, signal: AbortSignal.timeout(5000),
  });
  const task = (await status.json()).cards[0];
  assert.equal(task.title, 'Packaged check');
  assert.equal(task.state, 'done');
  const briefing = await fetch(origin + '/briefing.mjs', { signal: AbortSignal.timeout(5000) });
  assert.equal(briefing.status, 200);
  const question = await post('/api/host/dashboard/question', { question: 'Use package?', choices: ['Yes', 'Later'] });
  await post(sessionPath + '/answer', { questionId: question.questionId, choice: 'Yes' }, viewer.viewerToken);
  const result = await post('/api/host/dashboard/answer', { sessionId: paired.id, questionId: question.questionId });
  assert.equal(result.answer, 'Yes');
  console.log('Packaged CLI delivered a task result and a paired device reply.');
  if (process.platform === 'darwin' && process.env.GITHUB_ACTIONS === 'true') {
    const settings = await fetch(origin + '/api/host/recording-settings', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(6000),
    });
    assert.equal(settings.status, 200);
    assert.ok((await settings.json()).requested);
    console.log('macOS accepted the screen recording settings request from the packaged CLI.');
  }
} finally {
  cli.kill('SIGTERM');
  const [code] = await done;
  assert.equal(code, 0);
}
