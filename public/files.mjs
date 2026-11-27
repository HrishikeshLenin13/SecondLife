// An ordered channel carries one explicitly accepted file at a time.
const limit = 64 * 1024 * 1024;
const chunkSize = 16 * 1024;

export class FileShelf {
  constructor(panel, channel) {
    this.channel = channel;
    this.panel = panel;
    this.abort = new AbortController();
    this.incoming = null;
    this.outgoing = null;
    this.url = null;
    this.ui = Object.fromEntries([...panel.querySelectorAll('[data-file]')].map(el => [el.dataset.file, el]));
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = 65536;
    const listen = (target, type, handler) => target.addEventListener(type, handler, { signal: this.abort.signal });
    listen(channel, 'message', e => { try { this.receive(e.data); } catch { this.fail('Transfer interrupted.'); } });
    listen(channel, 'close', () => this.close());
    listen(this.ui.offer, 'click', () => this.offer());
    listen(this.ui.accept, 'click', () => {
      if (!this.incoming || this.incoming.accepted) return;
      this.incoming.accepted = true;
      this.ui.accept.hidden = this.ui.decline.hidden = true;
      this.send('accept');
    });
    listen(this.ui.decline, 'click', () => { this.incoming = null; this.send('decline'); this.reset('Offer declined.'); });
    this.panel.hidden = false;
    this.reset('Choose a file to share.');
  }

  reset(message) {
    this.ui.status.textContent = message;
    this.ui.accept.hidden = this.ui.decline.hidden = true;
    this.ui.offer.disabled = Boolean(this.incoming || this.outgoing);
  }

  send(type, fields = {}) {
    if (this.channel.readyState === 'open') this.channel.send(JSON.stringify({ type, ...fields }));
  }

  offer() {
    const file = this.ui.input.files[0];
    if (!file || this.outgoing || this.incoming || this.channel.readyState !== 'open') return;
    if (file.size > limit) { this.reset('Choose a file of 64 MiB or less.'); return; }
    this.outgoing = { file, accepted: false };
    this.reset('Waiting for the other device to accept.');
    this.send('offer', { name: file.name.slice(0, 200), size: file.size });
  }

  receive(data) {
    if (data instanceof ArrayBuffer) {
      const f = this.incoming;
      if (!f?.accepted || data.byteLength === 0 || data.byteLength > chunkSize || f.bytes + data.byteLength > f.size) return this.fail('Invalid file data.');
      f.chunks.push(data);
      f.bytes += data.byteLength;
      this.ui.status.textContent = 'Received ' + Math.floor(100 * f.bytes / f.size) + '%';
      return;
    }
    if (typeof data !== 'string' || data.length > 2048) return this.fail('Invalid transfer message.');
    const msg = JSON.parse(data);
    if (msg.type === 'offer') {
      if (this.outgoing || this.incoming) { this.send('decline'); return; }
      if (!Number.isSafeInteger(msg.size) || msg.size < 0 || msg.size > limit || typeof msg.name !== 'string' || msg.name.length > 200) return this.fail('Invalid file offer.');
      this.incoming = { name: msg.name.replace(/[\\/\x00-\x1f]/g, '_') || 'received-file', size: msg.size, chunks: [], bytes: 0, accepted: false };
      this.reset(this.incoming.name + ' · ' + msg.size.toLocaleString() + ' bytes');
      this.ui.accept.hidden = this.ui.decline.hidden = false;
    } else if (msg.type === 'accept' && this.outgoing && !this.outgoing.accepted) {
      this.outgoing.accepted = true;
      void this.transmit(this.outgoing.file).catch(() => this.fail('Transfer interrupted.'));
    } else if (msg.type === 'decline' && this.outgoing && !this.outgoing.accepted) {
      this.outgoing = null; this.reset('Offer declined. Choose another file.');
    } else if (msg.type === 'end' && this.incoming?.accepted) {
      const f = this.incoming;
      if (f.bytes !== f.size) return this.fail('Incomplete file.');
      if (this.url) URL.revokeObjectURL(this.url);
      this.url = URL.createObjectURL(new Blob(f.chunks, { type: 'application/octet-stream' }));
      this.ui.save.href = this.url;
      this.ui.save.download = f.name;
      this.ui.save.textContent = 'Save ' + f.name;
      this.ui.save.hidden = false;
      this.incoming = null; this.send('received'); this.reset('File ready to save.');
    } else if (msg.type === 'received' && this.outgoing?.accepted) {
      this.outgoing = null; this.reset('File delivered.');
    }
  }

  async transmit(file) {
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      while (this.channel.bufferedAmount > 256 * 1024) {
        if (this.abort.signal.aborted) return;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      const bytes = await file.slice(offset, offset + chunkSize).arrayBuffer();
      if (this.abort.signal.aborted) return;
      this.channel.send(bytes);
    }
    this.send('end');
  }

  fail(message) {
    this.ui.status.textContent = message;
    this.channel.close();
    this.close();
  }

  close() {
    this.abort.abort();
    this.incoming = this.outgoing = null;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    this.ui.save.removeAttribute('href');
    this.ui.save.hidden = true;
    this.ui.input.value = '';
    this.panel.hidden = true;
  }
}
