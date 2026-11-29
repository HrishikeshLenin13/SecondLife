import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { constants } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { dashboardClient } from './dashboard-client.mjs';

export const trackUsage = 'Usage: secondlife track [--title NAME] [--session ID] -- PROGRAM [ARG ...]';

function childCommand(program, args) {
  // Windows distributes npm and npx as shell shims. Run their JS entry point
  // directly so project arguments never need command-shell quoting.
  if (process.platform === 'win32' && /^(npm|npx)(\.cmd)?$/i.test(program)) {
    const name = program.toLowerCase().split('.')[0];
    const dirs = (process.env.PATH || '').split(delimiter).filter(Boolean);
    for (const dir of [...dirs, dirname(process.execPath)]) {
      if (!existsSync(join(dir, name + '.cmd'))) continue;
      const cli = join(dir, 'node_modules', 'npm', 'bin', name + '-cli.js');
      if (existsSync(cli)) return [process.execPath, [cli, ...args]];
      break;
    }
  }
  return [program, args];
}

async function execute(program, args) {
  const [file, argv] = childCommand(program, args);
  const child = spawn(file, argv, { stdio: 'inherit', shell: false });
  const forward = sig => { if (child.exitCode === null && child.signalCode === null) child.kill(sig); };
  process.on('SIGINT', forward);
  process.on('SIGTERM', forward);
  try {
    return await new Promise(resolve => {
      child.once('error', error => {
        console.error('secondlife track: ' + error.message);
        resolve({ code: error.code === 'ENOENT' ? 127 : 126, cause: 'Could not start program' });
      });
      child.once('close', (code, signal) => resolve(signal
        ? { code: 128 + (constants.signals[signal] || 0), cause: signal }
        : { code, cause: 'Exit ' + code }));
    });
  } finally {
    process.off('SIGINT', forward);
    process.off('SIGTERM', forward);
  }
}

export async function track(argv) {
  const split = argv.indexOf('--');
  if (split === -1 && argv.length === 1 && ['--help', '-h'].includes(argv[0])) {
    console.log(trackUsage);
    return 0;
  }
  if (split === -1 || !argv[split + 1]) throw new Error(trackUsage);
  const { values } = parseArgs({ args: argv.slice(0, split), options: {
    title: { type: 'string' }, session: { type: 'string' },
  } });
  const program = argv[split + 1];
  const title = (values.title ?? basename(program)).trim();
  if (!title || title.length > 80) throw new Error('Use a task title between 1 and 80 characters.');
  if (values.session !== undefined && !/^[a-f0-9]{24}$/.test(values.session)) throw new Error('Use the session ID shown on the host dashboard.');

  const taskId = randomUUID();
  let client, sessionId, sequence = 0;
  try {
    client = dashboardClient();
    const first = await client.publish({ title, taskId, state: 'running', sequence, sessionId: values.session });
    if (!first.sessionId || first.taskId !== taskId) throw new Error('Update the host to a release that supports command tracking.');
    sessionId = first.sessionId;
  } catch (error) {
    console.error('SecondLife tracking unavailable. Running the command locally. ' + error.message);
  }
  const update = (state, detail) => client.publish({ sessionId, taskId, title, state, detail, sequence: ++sequence });
  let inFlight = null;
  const timer = sessionId && setInterval(() => {
    if (!inFlight) inFlight = update('running', '').catch(() => {}).finally(() => { inFlight = null; });
  }, 30_000);
  const started = performance.now();
  try {
    const result = await execute(program, argv.slice(split + 2));
    clearInterval(timer);
    const elapsed = ((performance.now() - started) / 1000).toFixed(1) + 's';
    if (sessionId) {
      await inFlight;
      try { await update(result.code === 0 ? 'done' : 'blocked', result.cause + ' · ' + elapsed); }
      catch (error) { console.error('SecondLife could not deliver the final status. ' + error.message); }
    }
    return result.code;
  } finally {
    clearInterval(timer);
  }
}
