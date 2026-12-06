import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createApp } from '../../src/index.mjs';

test('MCP task publication follows dashboard approval and revocation', async t => {
  const http = createApp({ addresses: [] });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => http.close());
  const origin = 'http://127.0.0.1:' + http.address().port;
  const client = new Client({ name: 'integration-test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath,
    args: [fileURLToPath(new URL('./server.mjs', import.meta.url))], env: { SECONDLIFE_ORIGIN: origin } }));
  t.after(() => client.close());
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['publish_task', 'ask_on_device', 'request_device_check', 'get_device_answer']);
  const call = (args = {}) => client.callTool({ name: 'publish_task', arguments: { title: 'Compile', state: 'running', ...args } });
  const api = async (path, body, token) => {
    const res = await fetch(origin + path, { method: body ? 'POST' : 'GET',
      headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + (token || '') }, body: JSON.stringify(body) });
    assert.ok(res.ok, path + ' ' + res.status);
    return res.json();
  };
  const pair = async () => {
    const session = await api('/api/host/session', { capability: 'dashboard' });
    const base = '/api/session/' + session.id;
    const viewer = await api(base + '/join', { invite: session.invite });
    return { ...session, base, ...viewer };
  };
  const a = await pair();
  assert.equal((await call()).isError, true);
  await api(a.base + '/resolve', { approved: true }, a.hostToken);
  assert.ok(!(await call()).isError);
  assert.ok(!(await call({ state: 'done', percent: 100 })).isError);
  const read = () => api(a.base + '/status', undefined, a.viewerToken);
  const { cards } = await read();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].percent, 100);
  assert.equal(cards[0].state, 'done');
  const invoke = (name, args) => client.callTool({ name, arguments: args });
  const unpack = (reply) => { assert.ok(!reply.isError, reply.content[0].text); return JSON.parse(reply.content[0].text); };
  const input = { question: 'Which report?', choices: ['Summary', 'Full'], requestId: 'reports-1' };
  const question = unpack(await invoke('ask_on_device', input));
  assert.equal(question.sessionId, a.id);
  assert.equal(question.status, 'pending');
  assert.equal(unpack(await invoke('ask_on_device', input)).questionId, question.questionId);
  const handle = { sessionId: a.id, questionId: question.questionId };
  assert.equal(unpack(await invoke('get_device_answer', handle)).answer, null);
  const waiting = invoke('get_device_answer', { ...handle, waitSeconds: 5 });
  await api(a.base + '/answer', { questionId: question.questionId, choice: 'Full' }, a.viewerToken);
  const response = unpack(await waiting);
  assert.equal(response.status, 'answered');
  assert.equal(response.answer, 'Full');
  assert.deepEqual((await read()).questions[0], response);
  const b = await pair();
  await api(b.base + '/resolve', { approved: true }, b.hostToken);
  assert.equal((await call()).isError, true);
  assert.ok(!(await call({ sessionId: b.id })).isError);
  assert.deepEqual((await read()).cards, cards);
  assert.equal((await invoke('ask_on_device', input)).isError, true);
  assert.equal((await invoke('get_device_answer', { ...handle, sessionId: b.id })).isError, true);
  await api(b.base + '/close', {}, b.viewerToken);
  assert.equal((await call({ sessionId: b.id })).isError, true);
  await api(a.base + '/close', {}, a.viewerToken);
  assert.equal((await invoke('get_device_answer', handle)).isError, true);
});
