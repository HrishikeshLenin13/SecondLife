// MIDI messages travel only through the paired control-surface channel.
// Restrict output to eight note buttons and two continuous controllers.
export function validControl(bytes) {
  if (!Array.isArray(bytes) || bytes.length !== 3 || !bytes.every(Number.isInteger)) return false;
  const [status, index, value] = bytes;
  if (value < 0 || value > 127) return false;
  if (status === 144 || status === 128) return index >= 36 && index < 44;
  return status === 176 && (index === 16 || index === 17);
}

export class ControlSurface {
  constructor(role, channel, report) {
    this.channel = channel;
    this.report = report;
    this.abort = new AbortController();
    this.notes = new Set();
    this.panel = document.getElementById(role === 'host' ? 'midi-host' : 'midi-device');
    this.panel.hidden = false;
    if (role === 'host') this.host(); else this.device();
    this.listen(channel, 'close', () => this.close());
  }

  listen(target, type, listener) {
    target.addEventListener(type, listener, { signal: this.abort.signal });
  }

  host() {
    const ports = document.getElementById('midi-port');
    this.listen(document.getElementById('enable-midi'), 'click', async () => {
      try {
        if (!navigator.requestMIDIAccess) throw new Error('Use a host browser with Web MIDI support.');
        const access = await navigator.requestMIDIAccess({ sysex: false });
        if (this.abort.signal.aborted) return;
        const update = () => {
          this.silence();
          this.output = null;
          ports.replaceChildren(new Option('Select a MIDI output', ''), ...Array.from(access.outputs.values(), p => new Option(p.name, p.id)));
        };
        update();
        this.listen(access, 'statechange', update);
        this.listen(ports, 'change', () => { this.silence(); this.output = access.outputs.get(ports.value); });
        this.report('Choose a MIDI port routed to your music or editing app.');
      } catch (error) { this.report(error.message, true); }
    });
    this.listen(this.channel, 'message', event => {
      if (typeof event.data !== 'string' || event.data.length > 20) return;
      let bytes;
      try { bytes = JSON.parse(event.data); } catch { return; }
      if (!validControl(bytes)) return;
      document.getElementById('midi-value').textContent = bytes.join(' · ');
      if (!this.output) return;
      try {
        this.output.send(bytes);
        if (bytes[0] === 144) this.notes.add(bytes[1]);
        if (bytes[0] === 128) this.notes.delete(bytes[1]);
      } catch (error) { this.report(error.message, true); }
    });
  }

  device() {
    const pads = document.getElementById('pads');
    pads.replaceChildren();
    for (let i = 0; i < 8; i++) {
      const button = document.createElement('button');
      button.className = 'button secondary';
      button.textContent = 'Pad ' + (i + 1);
      // Finite pulses also work with keyboard activation and screen readers.
      this.listen(button, 'click', () => {
        this.send([144, 36 + i, 100]);
        setTimeout(() => this.send([128, 36 + i, 0]), 100);
      });
      pads.append(button);
    }
    for (const input of this.panel.querySelectorAll('input[type=range]')) {
      this.listen(input, 'input', () => this.send([176, Number(input.dataset.cc), Number(input.value)]));
    }
    const tilt = document.getElementById('enable-tilt');
    tilt.disabled = false;
    this.listen(tilt, 'click', async () => {
      try {
        const sensor = window.DeviceOrientationEvent;
        if (!sensor) throw new Error('Orientation sensing is unavailable on this device.');
        if (sensor.requestPermission && await sensor.requestPermission() !== 'granted') throw new Error('Sensor permission was declined.');
        if (this.abort.signal.aborted) return;
        let last = 0;
        this.listen(window, 'deviceorientation', event => {
          if (!Number.isFinite(event.gamma) || performance.now() - last < 50) return;
          last = performance.now();
          this.send([176, 16, Math.round((Math.max(-90, Math.min(90, event.gamma)) + 90) * 127 / 180)]);
        });
        tilt.disabled = true;
        this.report('Tilt the device to move controller 16. Disconnect to stop.');
      } catch (error) { this.report(error.message, true); }
    });
  }

  send(bytes) {
    if (!this.abort.signal.aborted && this.channel.readyState === 'open' && this.channel.bufferedAmount < 4096) this.channel.send(JSON.stringify(bytes));
  }

  silence() {
    for (const note of this.notes) {
      try { this.output?.send([128, note, 0]); } catch { /* Port disconnected. */ }
    }
    this.notes.clear();
  }

  close() {
    this.silence();
    this.abort.abort();
    this.panel.hidden = true;
  }
}
