import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:https';
import { createApp } from '../src/index.mjs';

function exchange(base, path, { ca, secret, body, type = 'application/json' } = {}) {
  return new Promise((resolve, reject) => {
    let payload = body;
    if (body !== undefined && type === 'application/json') payload = JSON.stringify(body);
    const req = request(base + path, {
      ca, method: payload === undefined ? 'GET' : 'POST',
      headers: {
        ...(secret ? { Authorization: 'Bearer ' + secret } : {}),
        ...(payload !== undefined ? { Origin: base, 'Content-Type': type, 'Content-Length': Buffer.byteLength(payload) } : {}),
      },
    }, res => {
      const chunks = [];
      res.on('data', data => chunks.push(data));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(payload);
  });
}

test('trusted HTTPS supports pairing and compatibility frames', async t => {
  if (spawnSync('openssl', ['version']).status !== 0) return t.skip('OpenSSL command unavailable');
  const folder = await mkdtemp(join(tmpdir(), 'secondlife-tls-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const keyPath = join(folder, 'test-key.pem');
  const certPath = join(folder, 'test-cert.pem');
  // Certificates below exist solely for this isolated test.
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    '-keyout', keyPath, '-out', certPath], { stdio: 'ignore' });
  const [cert, key] = await Promise.all([readFile(certPath), readFile(keyPath)]);
  const server = createApp({ addresses: [], tls: { cert, key } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'https://127.0.0.1:' + server.address().port;
  const send = (path, args = {}) => exchange(base, path, { ca: cert, ...args });
  assert.equal((await send('/host')).status, 200);
  await assert.rejects(exchange(base, '/host'));
  const info = JSON.parse((await send('/api/host/info')).bytes);
  assert.equal(info.secure, true);
  const a = JSON.parse((await send('/api/host/session', { body: { capability: 'display-compat' } })).bytes);
  const path = '/api/session/' + a.id;
  const v = JSON.parse((await send(path + '/join', { body: { invite: a.invite } })).bytes);
  assert.equal((await send(path + '/resolve', { secret: a.hostToken, body: { approved: true } })).status, 200);
  const frame = Buffer.from([255, 216, 42, 255, 217]);
  assert.equal((await send(path + '/frame', { secret: a.hostToken, type: 'image/jpeg', body: frame })).status, 204);
  assert.deepEqual((await send(path + '/frame', { secret: v.viewerToken })).bytes, frame);
});
