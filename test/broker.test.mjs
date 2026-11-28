import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Broker } from '../src/broker.mjs';

function paired(b = new Broker()) {
  const session = b.create();
  const receiver = b.join(session.id, session.invite);
  return { b, ...session, ...receiver };
}

test('invites are random, single-use, and require explicit host approval', () => {
  const b = new Broker();
  const a = b.create();
  const other = b.create();
  assert.notEqual(a.invite, other.invite);
  assert.throws(() => b.join(a.id, other.invite), { status: 403 });
  const v = b.join(a.id, a.invite);
  assert.throws(() => b.join(a.id, a.invite), { status: 403 });
  assert.equal(v.code, b.status(a.id, a.hostToken).code);
  assert.equal(b.status(a.id, v.viewerToken).state, 'pending');
  assert.throws(() => b.resolve(a.id, v.viewerToken, true), { status: 403 });
  assert.throws(() => b.signal(a.id, a.hostToken, { type: 'offer', sdp: 'sdp' }), { status: 409 });
  b.resolve(a.id, a.hostToken, true);
  assert.equal(b.status(a.id, v.viewerToken).state, 'approved');
});

test('only the opposing credential can read queued signaling, in order', () => {
  const { b, id, hostToken, viewerToken } = paired();
  b.resolve(id, hostToken, true);
  const offer = { type: 'offer', sdp: 'test SDP' };
  const ice = { type: 'ice', candidate: { candidate: 'candidate:test', sdpMid: '0', sdpMLineIndex: 0 } };
  b.signal(id, hostToken, offer);
  b.signal(id, hostToken, ice);
  assert.deepEqual(b.status(id, hostToken).messages, []);
  assert.throws(() => b.status(id, 'wrong'), { status: 403 });
  assert.deepEqual(b.status(id, viewerToken).messages, [offer, ice]);
  // A dropped HTTP response can be retried without losing signaling.
  const retry = b.status(id, viewerToken);
  assert.deepEqual(retry.messages, [offer, ice]);
  assert.equal(retry.cursor, 2);
  assert.deepEqual(b.status(id, viewerToken, retry.cursor).messages, []);
  assert.throws(() => b.status(id, viewerToken, 3), { status: 400 });
  assert.throws(() => b.signal(id, viewerToken, offer), { status: 400 });
});

test('declining and ending sessions block signaling', () => {
  const a = paired();
  a.b.resolve(a.id, a.hostToken, false);
  assert.equal(a.b.status(a.id, a.viewerToken).state, 'declined');
  assert.throws(() => a.b.signal(a.id, a.hostToken, { type: 'offer', sdp: 'x' }), { status: 409 });
  const b = paired();
  b.b.resolve(b.id, b.hostToken, true);
  b.b.close(b.id, b.viewerToken);
  assert.equal(b.b.status(b.id, b.hostToken).state, 'closed');
});

test('expiration invalidates credentials and bounded capacity protects memory', () => {
  let clock = 0;
  const b = new Broker({ clock: () => clock, pairingMs: 100 });
  const a = b.create();
  for (let i = 0; i < 7; i++) b.create();
  assert.throws(() => b.create(), { status: 429 });
  clock = 100;
  assert.throws(() => b.status(a.id, a.hostToken), { status: 404 });
  assert.ok(b.create().id);
});

test('active sessions expire, and signaling queue has a hard limit', () => {
  let clock = 0;
  const b = new Broker({ clock: () => clock, activeMs: 200 });
  const a = paired(b);
  b.resolve(a.id, a.hostToken, true);
  for (let i = 0; i < 128; i++) b.signal(a.id, a.hostToken, { type: 'offer', sdp: 'x' });
  assert.throws(() => b.signal(a.id, a.hostToken, { type: 'offer', sdp: 'x' }), { status: 429 });
  clock = 200;
  assert.throws(() => b.status(a.id, a.viewerToken), { status: 404 });
});

test('rapid re-pairing preserves a bounded terminal history without exhausting active slots', () => {
  const b = new Broker();
  for (let i = 0; i < 100; i++) {
    const s = paired(b);
    b.close(s.id, s.viewerToken);
    assert.equal(b.status(s.id, s.hostToken).state, 'closed');
  }
  assert.ok(b.sessions.size <= 64);
  assert.ok(b.create().id);
});
