import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DisplayPeer } from '../public/peer.mjs';

class FakePeerConnection {
  constructor(options) { this.options = options; this.calls = []; }
  async createOffer() { return { type: 'offer', sdp: 'offer-sdp' }; }
  async createAnswer() { return { type: 'answer', sdp: 'answer-sdp' }; }
  async setLocalDescription(desc) { this.localDescription = desc; this.calls.push('local:' + desc.type); }
  async setRemoteDescription(desc) { this.remoteDescription = desc; this.calls.push('remote:' + desc.type); }
  async addIceCandidate(c) { this.calls.push('ice:' + c.candidate); }
  addTrack(track) { this.calls.push('track:' + track.id); }
  close() { this.calls.push('close'); }
  async getStats() { return new Map([['video', { type: 'inbound-rtp', kind: 'video', frameWidth: 640, frameHeight: 360, framesPerSecond: 10, bytesReceived: 30000, timestamp: 123 }]]); }
}

globalThis.RTCPeerConnection = FakePeerConnection;

test('viewer buffers early ICE and answers only after remote description', async () => {
  const sends = [];
  const viewer = new DisplayPeer({ role: 'viewer', send: (message) => sends.push(message) });
  await viewer.receive({ type: 'ice', candidate: { candidate: 'test' } });
  assert.deepEqual(viewer.pc.calls, []);
  await viewer.receive({ type: 'offer', sdp: 'offer-sdp' });
  assert.deepEqual(viewer.pc.calls, ['remote:offer', 'ice:test', 'local:answer']);
  assert.deepEqual(sends, [{ type: 'answer', sdp: 'answer-sdp' }]);
  assert.deepEqual(viewer.pc.options.iceServers, []);
  viewer.close();
  assert.equal(viewer.pendingIce.length, 0);
});

test('host publishes video tracks and accepts the answer; viewer cannot publish', async () => {
  const sends = [];
  const host = new DisplayPeer({ role: 'host', send: (message) => sends.push(message) });
  const videoTrack = { id: 'display' };
  await host.publish({ getVideoTracks: () => [videoTrack] });
  assert.deepEqual(host.pc.calls, ['track:display', 'local:offer']);
  assert.equal(videoTrack.contentHint, 'detail');
  assert.deepEqual(sends, [{ type: 'offer', sdp: 'offer-sdp' }]);
  await host.receive({ type: 'answer', sdp: 'answer-sdp' });
  assert.equal(host.pc.calls.at(-1), 'remote:answer');
  const viewer = new DisplayPeer({ role: 'viewer', send: () => {} });
  await assert.rejects(() => viewer.publish({}), /Only the host/);
  assert.deepEqual(await viewer.stats(), { width: 640, height: 360, fps: 10, bytes: 30000, timestamp: 123 });
  host.close(); viewer.close();
});

test('pending ICE is bounded and no outbound messages are sent after closing', async () => {
  const sends = [];
  const peer = new DisplayPeer({ role: 'viewer', send: (message) => sends.push(message) });
  for (let i = 0; i < 128; i++) await peer.receive({ type: 'ice', candidate: { candidate: 'test' } });
  await assert.rejects(() => peer.receive({ type: 'ice', candidate: { candidate: 'test' } }), /Too many/);
  peer.close();
  await peer.queue({ type: 'answer', sdp: 'unused' });
  assert.deepEqual(sends, []);
});

test('negotiation timeout reports a failure instead of hanging indefinitely', async () => {
  let report;
  const failed = new Promise(resolve => { report = resolve; });
  const peer = new DisplayPeer({ role: 'host', send: () => {}, onError: report, connectTimeoutMs: 10 });
  await peer.publish({ getVideoTracks: () => [{ id: 'test' }] });
  assert.match((await failed).message, /Direct connection timed out/);
  peer.close();
});
