import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, localAddresses } from '../src/index.mjs';

test('local address lookup tolerates unavailable network information', () => {
  assert.deepEqual(localAddresses(() => { throw new Error('Interface access denied'); }), []);
});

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

test('compatibility display carries only the latest approved JPEG and clears it on close', async (t) => {
  const server = createApp({ addresses: [] });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const req = (path, secret, body, type = 'application/json') => fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(secret ? { Authorization: 'Bearer ' + secret } : {}),
      ...(body === undefined ? {} : { Origin: base, 'Content-Type': type }) },
    body: type === 'application/json' && body !== undefined ? JSON.stringify(body) : body,
  });
  const a = await (await req('/api/host/session', null, { capability: 'display-compat' })).json();
  const prefix = '/api/session/' + a.id;
  const v = await (await req(prefix + '/join', null, { invite: a.invite })).json();
  const frame = Buffer.from([255,216,42,255,217]);
  assert.equal((await req(prefix + '/frame', v.viewerToken)).status, 409);
  await req(prefix + '/resolve', a.hostToken, { approved: true });
  assert.equal((await req(prefix + '/frame', v.viewerToken)).status, 204);
  assert.equal((await req(prefix + '/frame', v.viewerToken, frame, 'image/jpeg')).status, 403);
  assert.equal((await req(prefix + '/frame', a.hostToken, frame, 'image/jpeg')).status, 204);
  const result = await req(prefix + '/frame', v.viewerToken);
  assert.equal(result.headers.get('x-frame-version'), '1');
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), frame);
  assert.equal((await req(prefix + '/frame?after=1', v.viewerToken)).status, 204);
  await req(prefix + '/close', v.viewerToken, {});
  assert.equal((await req(prefix + '/frame', v.viewerToken)).status, 409);
});

test('only a local same-origin POST can request the fixed settings action', async t => {
  let calls = 0;
  const server = createApp({ addresses: ['192.0.2.1'], openRecordingSettings: async () => { calls++; } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const port = server.address().port;
  const origin = 'http://127.0.0.1:' + port;
  const target = origin + '/api/host/recording-settings';
  const post = headers => fetch(target, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' });
  assert.equal((await fetch(target)).status, 404);
  assert.equal((await post({})).status, 403);
  assert.equal((await post({ origin: 'https://elsewhere.invalid' })).status, 403);
  assert.equal((await post({ host: '192.0.2.1:' + port, origin: 'http://192.0.2.1:' + port })).status, 403);
  assert.equal(calls, 0);
  assert.equal((await post({ origin })).status, 200);
  assert.equal(calls, 1);
});
