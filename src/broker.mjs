import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

import { Dashboard } from './dashboard.mjs';
import { BrokerError } from './broker-error.mjs';
export { BrokerError };

const token = () => randomBytes(24).toString('base64url');
const id = () => randomBytes(12).toString('hex');
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));

export class Broker {
  constructor({ clock = Date.now, pairingMs = 600_000, activeMs = 7_200_000 } = {}) {
    this.clock = clock;
    this.pairingMs = pairingMs;
    this.activeMs = activeMs;
    this.sessions = new Map();
  }

  sweep() {
    for (const [key, s] of this.sessions) if (s.expiresAt <= this.clock()) this.sessions.delete(key);
  }

  create(capability = 'display') {
    if (!['display', 'display-compat', 'speakers', 'camera', 'microphone', 'controls', 'files', 'desk', 'dashboard'].includes(capability)) throw new BrokerError(400, 'Unknown capability.');
    this.sweep();
    const active = [...this.sessions.values()].filter(s => !['closed', 'declined'].includes(s.state));
    if (active.length >= 8) throw new BrokerError(429, 'Too many active sessions. End one first.');
    // Keep recent terminal states available long enough for the other device to poll.
    // Bound tombstones independently of active sessions.
    if (this.sessions.size >= 64) {
      const terminal = [...this.sessions].find(([, s]) => ['closed', 'declined'].includes(s.state));
      if (terminal) this.sessions.delete(terminal[0]);
    }
    const s = {
      capability, id: id(), invite: token(), host: token(), viewer: null, code: null,
      state: 'waiting', expiresAt: this.clock() + this.pairingMs,
      messages: { host: [], viewer: [] },
      frame: null, frameVersion: 0,
      sent: { host: 0, viewer: 0 },
      acknowledged: { host: 0, viewer: 0 },
    };
    this.sessions.set(s.id, s);
    return { id: s.id, invite: s.invite, hostToken: s.host, expiresAt: s.expiresAt };
  }

  get(key) {
    this.sweep();
    const s = this.sessions.get(key);
    if (!s) throw new BrokerError(404, 'Session expired or does not exist.');
    return s;
  }

  join(key, invite) {
    const s = this.get(key);
    if (s.state !== 'waiting' || !equal(invite, s.invite)) {
      throw new BrokerError(403, 'Invitation is invalid or already used.');
    }
    s.viewer = token();
    s.invite = null;
    s.code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    s.state = 'pending';
    return { viewerToken: s.viewer, code: s.code, capability: s.capability };
  }

  role(s, secret) {
    if (equal(s.host, secret)) return 'host';
    if (s.viewer && equal(s.viewer, secret)) return 'viewer';
    throw new BrokerError(403, 'Invalid session credential.');
  }

  status(key, secret, cursor = 0) {
    const s = this.get(key);
    const role = this.role(s, secret);
    if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > s.sent[role]) {
      throw new BrokerError(400, 'Invalid signaling cursor.');
    }
    s.acknowledged[role] = Math.max(s.acknowledged[role], cursor);
    s.messages[role] = s.messages[role].filter(entry => entry.seq > s.acknowledged[role]);
    return {
      state: s.state, role, code: s.state === 'pending' ? s.code : null,
      expiresAt: s.expiresAt, messages: s.messages[role].map(entry => entry.message),
      cursor: s.sent[role],
      ...s.dashboard?.snapshot(),
    };
  }

  resolve(key, secret, approved) {
    const s = this.get(key);
    if (this.role(s, secret) !== 'host') throw new BrokerError(403, 'Host approval required.');
    if (s.state !== 'pending') throw new BrokerError(409, 'No pending receiver.');
    if (typeof approved !== 'boolean') throw new BrokerError(400, 'Boolean decision required.');
    s.state = approved ? 'approved' : 'declined';
    if (approved && s.capability === 'dashboard') s.dashboard = new Dashboard(s.id, this.clock);
    s.code = null;
    s.expiresAt = this.clock() + (approved ? this.activeMs : 30_000);
    return { state: s.state };
  }

  localDashboard(sessionId) {
    this.sweep();
    if (sessionId !== undefined) {
      const dashboard = this.sessions.get(sessionId)?.dashboard;
      if (!dashboard) throw new BrokerError(409, 'The selected task dashboard is unavailable.');
      return dashboard;
    }
    const active = [...this.sessions.values()].filter(s => s.dashboard);
    if (active.length === 0) throw new BrokerError(409, 'Pair and approve a task dashboard first.');
    if (active.length > 1) throw new BrokerError(409, 'Choose a session ID from the host dashboard.');
    return active[0].dashboard;
  }

  answerQuestion(key, secret, data) {
    const session = this.get(key);
    if (this.role(session, secret) !== 'viewer') throw new BrokerError(403, 'Reply from the paired device.');
    if (!session.dashboard) throw new BrokerError(409, 'An approved task dashboard is required.');
    return session.dashboard.answer(data);
  }

  signal(key, secret, message) {
    const s = this.get(key);
    const role = this.role(s, secret);
    if (s.state !== 'approved') throw new BrokerError(409, 'Pairing has not been approved.');
    if (s.capability === 'dashboard') throw new BrokerError(409, 'Dashboard sessions use status polling.');
    if (s.capability === 'display-compat') throw new BrokerError(409, 'This session uses compatibility frames.');
    if (message.type === 'refresh-display') {
      if (s.capability !== 'display' || role !== 'viewer') throw new BrokerError(400, 'Invalid refresh request.');
    } else if (!validSignal(message, ['display', 'speakers'].includes(s.capability) ? role : (role === 'host' ? 'viewer' : 'host'))) throw new BrokerError(400, 'Invalid signaling message.');
    const target = role === 'host' ? 'viewer' : 'host';
    if (s.messages[target].length >= 128) throw new BrokerError(429, 'Receiver is not keeping up.');
    s.messages[target].push({ seq: ++s.sent[target], message });
    return { ok: true };
  }

  frameSession(key, secret, role) {
    const s = this.get(key);
    if (this.role(s, secret) !== role) throw new BrokerError(403, 'Incorrect frame credential.');
    if (s.capability !== 'display-compat' || s.state !== 'approved') throw new BrokerError(409, 'No approved compatibility display session.');
    return s;
  }

  setFrame(key, secret, bytes) {
    const s = this.frameSession(key, secret, 'host');
    if (!Buffer.isBuffer(bytes) || bytes.length < 4 || bytes.length > 512 * 1024 ||
      bytes[0] !== 255 || bytes[1] !== 216 || bytes[bytes.length - 2] !== 255 || bytes[bytes.length - 1] !== 217) {
      throw new BrokerError(400, 'Invalid JPEG frame.');
    }
    s.frame = bytes;
    s.frameVersion++;
  }

  getFrame(key, secret, after) {
    const s = this.frameSession(key, secret, 'viewer');
    if (!Number.isSafeInteger(after) || after < 0) throw new BrokerError(400, 'Invalid frame version.');
    return s.frame && s.frameVersion > after ? { bytes: s.frame, version: s.frameVersion } : null;
  }

  close(key, secret) {
    const s = this.get(key);
    this.role(s, secret);
    s.state = 'closed';
    s.code = null;
    s.messages = { host: [], viewer: [] };
    s.frame = null;
    delete s.dashboard;
    s.expiresAt = this.clock() + 30_000;
    return { ok: true };
  }
}

function validSignal(message, role) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return false;
  if (message.type === 'offer' || message.type === 'answer') {
    const expected = role === 'host' ? 'offer' : 'answer';
    return message.type === expected && typeof message.sdp === 'string' &&
      message.sdp.length > 0 && message.sdp.length <= 64_000;
  }
  if (message.type === 'ice') {
    const c = message.candidate;
    return c && typeof c === 'object' && typeof c.candidate === 'string' &&
      c.candidate.length <= 2048 &&
      (typeof c.sdpMid === 'string' || c.sdpMid === null) &&
      (Number.isInteger(c.sdpMLineIndex) || c.sdpMLineIndex === null);
  }
  if (message.type === 'stopped' && role === 'host') return true;
  return false;
}
