// A bounded, local HTTPS fallback for receivers that cannot negotiate WebRTC.
export class FrameDisplay {
  constructor({ url, secret, video, image, onFrame, onError }) {
    this.url = url;
    this.headers = { Authorization: 'Bearer ' + secret };
    this.video = video;
    this.image = image;
    this.onFrame = onFrame;
    this.onError = onError;
    this.closed = false;
    this.request = null;
    this.timer = null;
    this.objectUrl = null;
    this.version = 0;
    this.lastFrameAt = null;
  }

  startSender() {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    let maxWidth = 1280;
    this.run(async signal => {
      if (!this.video.videoWidth || !this.video.videoHeight) return;
      const scale = Math.min(1, maxWidth / this.video.videoWidth, 720 / this.video.videoHeight);
      const width = Math.max(1, Math.floor(this.video.videoWidth * scale));
      const height = Math.max(1, Math.floor(this.video.videoHeight * scale));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      ctx.drawImage(this.video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.72));
      if (signal.aborted || !blob) return;
      if (blob.size > 512 * 1024) {
        maxWidth = Math.max(320, Math.floor(canvas.width * 0.7));
        return;
      }
      const response = await fetch(this.url, {
        method: 'POST', headers: { ...this.headers, 'Content-Type': 'image/jpeg' },
        body: blob, signal,
      });
      if (!response.ok) throw new Error('Frame upload ended.');
      this.onFrame(canvas.width, canvas.height);
    }, 120);
  }

  startReceiver() {
    this.run(async signal => {
      const response = await fetch(this.url + '?after=' + this.version, {
        headers: this.headers, cache: 'no-store', signal,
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
      if (signal.aborted) return;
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
      if (this.closed) return;
      const start = performance.now();
      this.request = new AbortController();
      const deadline = setTimeout(() => this.request?.abort(), 3500);
      try {
        await operation(this.request.signal);
        failures = 0;
      } catch (error) {
        if (this.closed) return;
        if (++failures >= 3) { this.onError(error); return; }
      } finally {
        clearTimeout(deadline);
        this.request = null;
      }
      if (!this.closed) this.timer = setTimeout(step, Math.max(0, delay - (performance.now() - start)));
    };
    void step();
  }

  close() {
    this.closed = true;
    this.request?.abort();
    clearTimeout(this.timer);
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    if (this.image) {
      this.image.hidden = true;
      this.image.removeAttribute('src');
    }
  }
}
