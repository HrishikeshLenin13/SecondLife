// A bounded, local HTTPS fallback for receivers that cannot negotiate WebRTC.
export class FrameDisplay {
  constructor({ url, secret, video, image, onFrame, onError }) {
    this.url = url;
    this.headers = { Authorization: 'Bearer ' + secret };
    this.video = video;
    this.image = image;
    this.onFrame = onFrame;
    this.onError = onError;
    this.abort = new AbortController();
    this.timer = null;
    this.objectUrl = null;
    this.version = 0;
    this.lastFrameAt = null;
  }

  startSender() {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    this.run(async () => {
      if (!this.video.videoWidth || !this.video.videoHeight) return;
      const scale = Math.min(1, 1280 / this.video.videoWidth, 720 / this.video.videoHeight);
      canvas.width = Math.max(1, Math.floor(this.video.videoWidth * scale));
      canvas.height = Math.max(1, Math.floor(this.video.videoHeight * scale));
      ctx.drawImage(this.video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.72));
      if (!blob || blob.size > 512 * 1024 || this.abort.signal.aborted) return;
      const response = await fetch(this.url, {
        method: 'POST', headers: { ...this.headers, 'Content-Type': 'image/jpeg' },
        body: blob, signal: this.abort.signal,
      });
      if (!response.ok) throw new Error('Frame upload ended.');
      this.onFrame(canvas.width, canvas.height);
    }, 120);
  }

  startReceiver() {
    this.run(async () => {
      const response = await fetch(this.url + '?after=' + this.version, {
        headers: this.headers, cache: 'no-store', signal: this.abort.signal,
      });
      if (response.status === 204) {
        if (this.lastFrameAt !== null && Date.now() - this.lastFrameAt > 10_000) {
          this.close();
          this.onError(new Error('Display stopped updating. Reconnect to start a fresh session.'));
        }
        return;
      }
      if (!response.ok) throw new Error('Display session ended.');
      const blob = await response.blob();
      const next = Number(response.headers.get('X-Frame-Version'));
      if (!Number.isSafeInteger(next) || next <= this.version || blob.size > 512 * 1024) throw new Error('Invalid display frame.');
      if (this.abort.signal.aborted) return;
      this.image.hidden = false;
      const previous = this.objectUrl;
      this.objectUrl = URL.createObjectURL(blob);
      this.image.src = this.objectUrl;
      if (previous) URL.revokeObjectURL(previous);
      this.version = next;
      this.lastFrameAt = Date.now();
      this.onFrame();
    }, 120);
  }

  run(operation, delay) {
    let failures = 0;
    const step = async () => {
      if (this.abort.signal.aborted) return;
      try {
        await operation();
        failures = 0;
      } catch (error) {
        if (this.abort.signal.aborted) return;
        if (++failures >= 3) { this.onError(error); return; }
      }
      if (!this.abort.signal.aborted) this.timer = setTimeout(step, delay);
    };
    void step();
  }

  close() {
    this.abort.abort();
    clearTimeout(this.timer);
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    if (this.image) {
      this.image.hidden = true;
      this.image.removeAttribute('src');
    }
  }
}
