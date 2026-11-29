// WebRTC is used only for the explicitly chosen display stream. No data
// channels or remote input are enabled in this capability.
export class DisplayPeer {
  constructor({ role, send, onStream = () => {}, onConnection = () => {}, onError = () => {}, connectTimeoutMs = 30_000 }) {
    this.role = role;
    this.send = send;
    this.onError = onError;
    this.pendingIce = [];
    this.outbound = Promise.resolve();
    this.closed = false;
    this.lastRefresh = -Infinity;
    this.everConnected = false;
    this.connectTimeoutMs = connectTimeoutMs;
    this.connectTimer = null;
    this.pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
    this.pc.onicecandidate = ({ candidate }) => {
      if (candidate && !this.closed) this.queue({ type: 'ice', candidate: candidate.toJSON() });
    };
    this.pc.ontrack = ({ track, streams }) => {
      if (role === 'viewer') onStream(streams[0] || new MediaStream([track]));
    };
    this.pc.onconnectionstatechange = () => {
      if (this.pc.connectionState === 'connected') this.everConnected = true;
      if (['connected', 'failed', 'closed'].includes(this.pc.connectionState)) clearTimeout(this.connectTimer);
      onConnection(this.pc.connectionState);
    };
  }

  armConnectionTimeout() {
    if (this.connectTimer || this.closed || this.pc.connectionState === 'connected') return;
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      if (!this.closed && this.pc.connectionState !== 'connected') {
        this.onError(new Error('Direct connection timed out. Check the devices are on the same network. For display sharing, try compatibility mode with trusted HTTPS.'));
      }
    }, this.connectTimeoutMs);
  }

  queue(message) {
    this.outbound = this.outbound.then(() => {
      if (!this.closed) return this.send(message);
    }).catch((error) => { if (!this.closed) this.onError(error); });
    return this.outbound;
  }

  async startChannel(label) {
    const channel = this.pc.createDataChannel(label, { ordered: true });
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    this.armConnectionTimeout();
    await this.queue({ type: 'offer', sdp: this.pc.localDescription.sdp });
    return channel;
  }

  async publish(stream, capability = 'display') {
    if (this.role !== 'host') throw new Error('Only the host can publish a display.');
    const tracks = ['microphone', 'speakers'].includes(capability) ? stream.getAudioTracks() : stream.getVideoTracks();
    for (const track of tracks) {
      if (track.kind !== 'audio') track.contentHint = capability === 'camera' ? 'motion' : 'detail';
      this.pc.addTrack(track, stream);
    }
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    this.armConnectionTimeout();
    await this.queue({ type: 'offer', sdp: this.pc.localDescription.sdp });
  }

  async refreshDisplay() {
    if (this.closed || !this.everConnected || this.pc.signalingState !== 'stable') return false;
    const now = performance.now();
    if (now - this.lastRefresh < 5000) return false;
    this.lastRefresh = now;
    if (this.role === 'viewer') {
      await this.queue({ type: 'refresh-display' });
    } else {
      const offer = await this.pc.createOffer({ iceRestart: true });
      if (this.closed) return false;
      await this.pc.setLocalDescription(offer);
      await this.queue({ type: 'offer', sdp: this.pc.localDescription.sdp });
    }
    return true;
  }

  async receive(message) {
    if (this.closed) return;
    if (message.type === 'refresh-display') {
      if (this.role === 'host') await this.refreshDisplay();
      return;
    }
    if (message.type === 'ice') {
      if (!this.pc.remoteDescription) {
        if (this.pendingIce.length >= 128) throw new Error('Too many pending ICE candidates.');
        this.pendingIce.push(message.candidate);
      }
      else await this.pc.addIceCandidate(message.candidate);
      return;
    }
    const expected = this.role === 'viewer' ? 'offer' : 'answer';
    if (message.type !== expected) return;
    this.armConnectionTimeout();
    await this.pc.setRemoteDescription({ type: message.type, sdp: message.sdp });
    for (const candidate of this.pendingIce.splice(0)) await this.pc.addIceCandidate(candidate);
    if (this.role === 'viewer') {
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      await this.queue({ type: 'answer', sdp: this.pc.localDescription.sdp });
    }
  }

  async stats() {
    if (this.closed) return null;
    const reports = await this.pc.getStats();
    for (const r of reports.values()) {
      if (r.type === (this.role === 'viewer' ? 'inbound-rtp' : 'outbound-rtp') && (r.kind === 'video' || r.mediaType === 'video')) {
        return { width: r.frameWidth, height: r.frameHeight, fps: r.framesPerSecond, bytes: r.bytesReceived ?? r.bytesSent, timestamp: r.timestamp };
      }
    }
    return null;
  }

  close() {
    this.closed = true;
    clearTimeout(this.connectTimer);
    this.pc.close();
    this.pendingIce.length = 0;
  }
}
