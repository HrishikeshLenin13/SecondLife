// Each device owns its strokes and notes. An ordered channel carries previews,
// then a complete stroke on pen-up so dropping a preview cannot lose ink.
const colors = ['#194e52', '#bd5541', '#345ca2', '#262a2a'];
const maxPoints = 512;
const maxStrokes = 96;
const maxNotes = 12;
const maxText = 4000;
const width = 1200;
const height = 750;

function validStroke(m) {
  return Number.isSafeInteger(m.id) && m.id > 0 && m.id < 2 ** 40 &&
    colors.includes(m.color) && Array.isArray(m.points) &&
    m.points.length >= 2 && m.points.length <= maxPoints * 2 && m.points.length % 2 === 0 &&
    m.points.every((v, i) => Number.isInteger(v) && v >= 0 && v <= (i % 2 ? height : width));
}

function linkFor(text) {
  if (!/^https?:\/\/\S+$/i.test(text)) return null;
  try {
    const url = new URL(text);
    return url.username || url.password ? null : url.href;
  } catch { return null; }
}

const markup = `
  <h3>Shared sketchpad</h3>
  <canvas width="1200" height="750" aria-label="Shared drawing surface"></canvas>
  <div class="desk-tools"><label>Pen color <select data-desk="color">
    <option value="#194e52">Teal</option><option value="#bd5541">Coral</option>
    <option value="#345ca2">Blue</option><option value="#262a2a">Black</option>
  </select></label><button class="button secondary" data-desk="undo">Undo my stroke</button>
  <button class="button secondary" data-desk="save">Save PNG</button></div>
  <form><label>Send a note or link<textarea data-desk="text" rows="2" maxlength="4000" placeholder="Paste a link, code snippet, or note"></textarea></label>
  <button class="button primary" type="submit" data-desk="send">Send to board</button></form>
  <p class="hint" role="status" data-desk="notice"></p>
  <ol aria-label="Recent notes" data-desk="notes"></ol>`;

export class DeskBoard {
  constructor(panel, role, channel, report) {
    this.panel = panel;
    this.role = role;
    this.channel = channel;
    this.report = report;
    this.abort = new AbortController();
    this.clock = 0;
    this.lastRemoteStroke = 0;
    this.strokes = [];
    this.localDraft = this.remoteDraft = null;
    this.pointer = null;
    this.paint = null;
    this.previewTimer = null;
    this.notes = [];
    panel.innerHTML = markup;
    this.ui = Object.fromEntries([...panel.querySelectorAll('[data-desk]')].map(el => [el.dataset.desk, el]));
    this.canvas = panel.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.draw();
    this.listen(channel, 'message', event => this.receive(event.data));
    this.listen(channel, 'close', () => { this.close(); report('Board disconnected. Pair again to start a fresh board.'); });
    this.listen(this.canvas, 'pointerdown', e => this.start(e));
    this.listen(this.canvas, 'pointermove', e => this.move(e));
    this.listen(this.canvas, 'pointerup', e => this.end(e));
    this.listen(this.canvas, 'lostpointercapture', e => this.end(e));
    this.listen(this.canvas, 'pointercancel', e => this.end(e));
    this.listen(this.ui.undo, 'click', () => this.undo());
    this.listen(this.ui.save, 'click', () => {
      const a = document.createElement('a');
      this.draw();
      a.download = 'SecondLife-board.png';
      a.href = this.canvas.toDataURL('image/png');
      a.click();
    });
    this.listen(panel.querySelector('form'), 'submit', e => {
      e.preventDefault();
      const text = this.ui.text.value;
      if (!text.trim() || text.length > maxText) return;
      const id = ++this.clock;
      if (!this.send({ type: 'note', id, text })) return;
      this.addNote(this.role, id, text);
      this.ui.text.value = '';
    });
    const ready = () => {
      panel.hidden = false;
      document.body.classList.add('desk-active');
      if (role === 'host') document.querySelector('#preview-title').textContent = 'Desk board';
      this.ui.notice.textContent = 'Both devices can draw and post. Save what you need before disconnecting.';
      report('Desk board connected.');
    };
    this.listen(channel, 'open', ready);
    if (channel.readyState === 'open') ready();
  }

  listen(target, type, fn) {
    target.addEventListener(type, fn, { signal: this.abort.signal });
  }

  send(m, preview = false) {
    if (preview && this.channel.bufferedAmount > 32768) return false;
    try {
      if (this.channel.readyState !== 'open' || this.channel.bufferedAmount > 262144) throw new Error();
      this.channel.send(JSON.stringify(m));
      return true;
    } catch {
      this.channel.close();
      this.report('The board connection was interrupted. Pair again to continue.', true);
      return false;
    }
  }

  point(e) {
    const rect = this.canvas.getBoundingClientRect();
    return [
      Math.max(0, Math.min(width, Math.round((e.clientX - rect.left) * width / rect.width))),
      Math.max(0, Math.min(height, Math.round((e.clientY - rect.top) * height / rect.height))),
    ];
  }

  start(e) {
    if (this.pointer !== null || e.button !== 0) return;
    if (this.strokes.filter(s => s.owner === this.role).length >= maxStrokes) {
      this.ui.notice.textContent = 'Your stroke limit is reached. Undo a stroke or save and start another board.';
      return;
    }
    this.pointer = e.pointerId;
    this.canvas.setPointerCapture(e.pointerId);
    this.localDraft = { id: ++this.clock, owner: this.role, color: this.ui.color.value, points: this.point(e) };
    this.preview();
  }

  move(e) {
    if (e.pointerId !== this.pointer) return;
    const p = this.localDraft.points;
    const [x, y] = this.point(e);
    if (x === p.at(-2) && y === p.at(-1)) return;
    if (p.length >= maxPoints * 2) this.localDraft.points = p.filter((_, i) => i % 4 < 2);
    this.localDraft.points.push(x, y);
    this.preview();
  }

  preview() {
    this.scheduleDraw();
    if (this.previewTimer !== null) return;
    this.previewTimer = setTimeout(() => {
      this.previewTimer = null;
      if (this.localDraft) this.send({ ...this.localDraft, type: 'preview' }, true);
    }, 40);
  }

  end(e) {
    if (e.pointerId !== this.pointer) return;
    if (e.type === 'pointerup') this.move(e);
    this.pointer = null;
    const stroke = this.localDraft;
    this.localDraft = null;
    if (this.send({ ...stroke, type: 'stroke' })) this.strokes.push(stroke);
    this.scheduleDraw();
  }

  undo() {
    const latest = this.strokes.filter(s => s.owner === this.role).at(-1);
    if (!latest || !this.send({ type: 'undo', id: latest.id })) return;
    this.strokes = this.strokes.filter(s => s !== latest);
    this.scheduleDraw();
  }

  receive(data) {
    if (typeof data !== 'string' || data.length > 25000) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || !Number.isSafeInteger(m.id) || m.id <= 0 || m.id >= 2 ** 40) return;
    const owner = this.role === 'host' ? 'viewer' : 'host';
    if (m.type === 'note') {
      if (typeof m.text !== 'string' || m.text.length > maxText || !m.text.trim()) return;
      this.addNote(owner, m.id, m.text);
    } else if (m.type === 'undo') {
      this.strokes = this.strokes.filter(s => s.owner !== owner || s.id !== m.id);
      this.scheduleDraw();
    } else if ((m.type === 'preview' || m.type === 'stroke') && validStroke(m)) {
      if (m.id <= this.lastRemoteStroke || this.strokes.filter(s => s.owner === owner).length >= maxStrokes) return;
      const stroke = { id: m.id, color: m.color, points: m.points, owner };
      if (m.type === 'stroke') {
        this.lastRemoteStroke = m.id;
        this.remoteDraft = null;
        this.strokes.push(stroke);
      } else this.remoteDraft = stroke;
      this.scheduleDraw();
    } else return;
    this.clock = Math.max(this.clock, m.id);
  }

  scheduleDraw() {
    if (this.paint !== null) return;
    this.paint = requestAnimationFrame(() => { this.paint = null; this.draw(); });
  }

  draw() {
    const ctx = this.ctx;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    const strokes = [...this.strokes, this.localDraft, this.remoteDraft].filter(Boolean);
    strokes.sort((a, b) => a.id - b.id || a.owner.localeCompare(b.owner));
    ctx.lineWidth = 5;
    ctx.lineJoin = ctx.lineCap = 'round';
    for (const { color, points } of strokes) {
      ctx.fillStyle = ctx.strokeStyle = color;
      ctx.beginPath();
      if (points.length === 2) {
        ctx.arc(points[0], points[1], 2.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.moveTo(points[0], points[1]);
        for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
        ctx.stroke();
      }
    }
    this.ui.undo.disabled = !this.strokes.some(s => s.owner === this.role);
    this.ui.save.disabled = !this.strokes.length;
  }

  addNote(owner, id, text) {
    if (this.notes.some(note => note.owner === owner && note.id === id)) return;
    const note = document.createElement('li');
    const label = document.createElement('small');
    label.textContent = owner === this.role ? 'You' : 'Paired device';
    const content = document.createElement('pre');
    content.textContent = text;
    const copy = document.createElement('button');
    copy.className = 'button secondary';
    copy.textContent = 'Copy';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        copy.textContent = 'Copied';
      } catch {
        const range = document.createRange();
        range.selectNodeContents(content);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        this.ui.notice.textContent = 'Note selected. Use your browser’s Copy action.';
      }
    };
    note.append(label, content, copy);
    const href = linkFor(text.trim());
    if (href) {
      const link = document.createElement('a');
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Open link';
      note.append(link);
    }
    this.notes.push({ owner, id, note });
    this.notes.sort((a, b) => b.id - a.id || a.owner.localeCompare(b.owner));
    const own = this.notes.filter(n => n.owner === owner);
    if (own.length > maxNotes) this.notes = this.notes.filter(n => n !== own.at(-1));
    this.ui.notes.replaceChildren(...this.notes.map(n => n.note));
  }

  close() {
    if (this.abort.signal.aborted) return;
    this.abort.abort();
    clearTimeout(this.previewTimer);
    cancelAnimationFrame(this.paint);
    this.paint = null;
    this.strokes = [];
    this.notes = [];
    this.localDraft = this.remoteDraft = null;
    document.body.classList.remove('desk-active');
    if (this.role === 'host') document.querySelector('#preview-title').textContent = 'Preview';
    this.panel.replaceChildren();
    this.panel.hidden = true;
  }
}
