import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/index.mjs';

test('end-to-end HTTP pairing, signaling, isolation and close', async (t) => {
  const server = createApp({ addresses: [] });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = (path, data, secret, origin = base) => fetch(base + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { ...(data === undefined ? {} : { 'content-type': 'application/json', origin }),
      ...(secret ? { authorization: 'Bearer ' + secret } : {}) },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  assert.equal((await request('/api/host/session', {}, '', 'https://example.com')).status, 403);
  const create = await request('/api/host/session', {});
  assert.equal(create.status, 201);
  const a = await create.json();
  const prefix = '/api/session/' + a.id;
  const join = await request(prefix + '/join', { invite: a.invite });
  assert.equal(join.status, 200);
  const v = await join.json();
  assert.equal((await request(prefix + '/status', undefined, 'wrong')).status, 403);
  assert.equal((await request(prefix + '/resolve', { approved: true }, v.viewerToken)).status, 403);
  assert.equal((await request(prefix + '/resolve', { approved: true }, a.hostToken)).status, 200);
  assert.equal((await request(prefix + '/signal', { type: 'offer', sdp: 'test' }, a.hostToken)).status, 200);
  const status = await (await request(prefix + '/status', undefined, v.viewerToken)).json();
  assert.equal(status.state, 'approved');
  assert.deepEqual(status.messages, [{ type: 'offer', sdp: 'test' }]);
  const retry = await (await request(prefix + '/status', undefined, v.viewerToken)).json();
  assert.deepEqual(retry.messages, status.messages);
  const ack = await (await request(prefix + '/status?cursor=' + status.cursor, undefined, v.viewerToken)).json();
  assert.deepEqual(ack.messages, []);
  assert.equal((await request(prefix + '/close', {}, v.viewerToken)).status, 200);
  assert.equal((await (await request(prefix + '/status', undefined, a.hostToken)).json()).state, 'closed');
});

test('host pages and static assets are served with restrictive response headers', async (t) => {
  const server = createApp({ addresses: [] });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  for (const path of ['/host', '/view', '/app.mjs', '/peer.mjs', '/icon.svg', '/style.css']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(res.headers.get('permissions-policy').includes('camera=(self)'), path === '/view');
  }
  const info = await (await fetch(base + '/api/host/info')).json();
  assert.deepEqual(info, { addresses: [], lan: false, secure: false });
  assert.equal((await fetch(base + '/unrecognized')).status, 404);
});
