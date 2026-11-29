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
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['publish_task']);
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
  const b = await pair();
  await api(b.base + '/resolve', { approved: true }, b.hostToken);
  assert.equal((await call()).isError, true);
  assert.ok(!(await call({ sessionId: b.id })).isError);
  assert.deepEqual((await read()).cards, cards);
  await api(b.base + '/close', {}, b.viewerToken);
  assert.equal((await call({ sessionId: b.id })).isError, true);
});
