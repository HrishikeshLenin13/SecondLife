import { DashboardBriefing } from './briefing.mjs';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function freshness(card, now) {
  if (card.state !== 'running') return '';
  const seconds = Math.floor((now - card.updatedAt) / 1000);
  if (seconds < 90) return '';
  return 'Last update ' + Math.floor(seconds / 60) + ' min ago';
}

export class TaskDashboard {
  constructor(root, { postTask, ask, reply, onError }) {
    this.root = root;
    this.reply = reply;
    this.onError = onError;
    this.online = true;
    this.pending = new Set();
    this.questionRows = new Map();
    this.cardsKey = null;
    this.events = new AbortController();
    const options = { signal: this.events.signal };
    const briefing = root.querySelector('#desk-briefing');
    this.briefing = briefing ? new DashboardBriefing(briefing, this.events.signal) : null;
    const taskForm = root.querySelector('#task-form');
    const questionForm = root.querySelector('#question-form');
    const checkForm = root.querySelector('#check-form');
    if (checkForm) {
      let lastInput, requestId;
      checkForm.addEventListener('submit', async e => {
        e.preventDefault();
        const testUrl = checkForm.elements.target.value.trim();
        const question = checkForm.elements.instruction.value.trim();
        const key = JSON.stringify([testUrl, question]);
        if (key !== lastInput) { lastInput = key; requestId = crypto.randomUUID(); }
        if (await this.submit(checkForm, () => ask({ testUrl, question, requestId }))) {
          lastInput = null;
          checkForm.reset();
        }
      }, options);
    }
    if (taskForm) taskForm.addEventListener('submit', async e => {
      e.preventDefault();
      await this.submit(taskForm, () => postTask({ title: taskForm.elements.title.value, state: taskForm.elements.state.value }));
    }, options);
    if (questionForm) {
      let lastInput, requestId;
      questionForm.addEventListener('submit', async e => {
        e.preventDefault();
        const question = questionForm.elements.question.value.trim();
        const choices = [questionForm.elements.first.value.trim(), questionForm.elements.second.value.trim()];
        const key = JSON.stringify([question, choices]);
        if (lastInput !== key) {
          lastInput = key;
          requestId = crypto.randomUUID();
        }
        if (await this.submit(questionForm, () => ask({ question, choices, requestId }))) {
          lastInput = null;
          questionForm.reset();
        }
      }, options);
    }
    root.querySelector('#device-questions').addEventListener('click', e => {
      const button = e.target.closest('button[data-choice]');
      if (button) void this.answer(button.closest('li').dataset.id, button.dataset.choice);
    }, options);
  }

  async submit(form, send) {
    const button = form.querySelector('button');
    if (button.disabled || !this.online) return false;
    button.disabled = true;
    try { await send(); return !this.events.signal.aborted; }
    catch (error) { if (!this.events.signal.aborted) this.onError(error.message); return false; }
    finally { if (!this.events.signal.aborted) button.disabled = false; }
  }

  async answer(id, choice) {
    if (!this.online || this.pending.has(id)) return;
    this.pending.add(id);
    this.setButtons(id);
    try {
      const entry = this.questionRows.get(id);
      const observation = entry?.question.testUrl ? {
        width: window.innerWidth, height: window.innerHeight, note: entry.row.querySelector('textarea').value,
      } : undefined;
      const result = await this.reply({ questionId: id, choice, observation });
      // A poll started before this POST may still carry the pending version.
      // Once confirmed, a decision can never transition back to pending.
      if (!this.events.signal.aborted) {
        this.renderQuestion(result);
        this.renderBriefing();
      }
    } catch (error) {
      if (!this.events.signal.aborted) this.onError(error.message);
    } finally {
      this.pending.delete(id);
      this.setButtons(id);
    }
  }

  setButtons(id) {
    const entry = this.questionRows.get(id);
    for (const button of entry?.row.querySelectorAll('button') || []) {
      button.disabled = !this.online || this.pending.has(id);
    }
  }

  setOnline(online) {
    if (this.online === online) return;
    this.online = online;
    this.briefing?.setOnline(online);
    for (const id of this.questionRows.keys()) this.setButtons(id);
    for (const form of this.root.querySelectorAll('form')) {
      form.querySelector('fieldset').disabled = !online;
    }
  }

  renderQuestion(q) {
    const id = q.questionId;
    const existing = this.questionRows.get(id);
    if (existing && (existing.status === q.status || existing.status === 'answered')) return;
    const row = existing?.row || element('li');
    row.dataset.id = id;
    const title = element('strong', q.question);
    row.replaceChildren(title);
    if (q.status === 'pending' && this.reply) {
      if (q.testUrl) {
        const link = element('a', 'Open ' + new URL(q.testUrl).host + ' in a new tab');
        link.href = q.testUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        const label = element('label', 'Return here to record what happened (optional note)');
        const note = element('textarea');
        note.maxLength = 500;
        label.append(note);
        row.append(link, label);
      }
      const options = element('div', undefined, 'answer-choices');
      for (const choice of q.choices) {
        const button = element('button', choice, 'button secondary');
        button.type = 'button';
        button.dataset.choice = choice;
        options.append(button);
      }
      row.append(options);
    } else {
      const label = q.status === 'answered' ? 'Answer · ' + q.answer :
        q.status === 'expired' ? 'Expired without an answer' : 'Waiting for a reply';
      row.append(element('span', label, 'hint'));
      if (q.observation) {
        row.append(element('span', q.observation.note || 'No tester note.'));
        if (!this.reply) {
          const download = element('button', 'Download test report', 'button secondary');
          download.type = 'button';
          download.addEventListener('click', () => {
            const report = { version: 1, url: q.testUrl, check: q.question, result: q.answer,
              receiverViewport: { width: q.observation.width, height: q.observation.height },
              note: q.observation.note, receivedAt: new Date(q.observation.receivedAt).toISOString() };
            const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = 'device-check-' + q.questionId + '.json';
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          });
          row.append(download);
        }
      }
    }
    this.questionRows.set(id, { row, status: q.status, question: q });
    if (!existing) this.root.querySelector('#device-questions').prepend(row);
    this.setButtons(id);
  }

  render({ cards, questions = [], dashboardTime }) {
    const ages = cards.map(c => freshness(c, dashboardTime));
    const key = JSON.stringify([cards, ages]);
    if (this.cardsKey !== key) {
      this.cardsKey = key;
      const rows = cards.map((card, i) => {
        const row = element('li');
        const heading = element('div', undefined, 'task-heading');
        heading.append(element('strong', card.title), element('span', card.state, 'task-state ' + card.state));
        row.append(heading);
        if (card.percent != null) {
          const progress = element('progress');
          progress.max = 100;
          progress.value = card.percent;
          progress.setAttribute('aria-label', card.title + ' progress');
          row.append(progress, element('small', card.percent + '%'));
        }
        if (card.detail) row.append(element('span', card.detail));
        if (ages[i]) row.append(element('small', ages[i], 'hint'));
        return row;
      });
      if (!rows.length) rows.push(element('li', 'Waiting for the first task update.', 'hint'));
      this.root.querySelector('#task-cards').replaceChildren(...rows);
    }
    const ids = new Set(questions.map(q => q.questionId));
    for (const [id, entry] of this.questionRows) {
      if (!ids.has(id)) { entry.row.remove(); this.questionRows.delete(id); }
    }
    for (const q of questions) this.renderQuestion(q);
    this.root.querySelector('#questions-section').hidden = !questions.length;
    this.cards = cards;
    this.renderBriefing();
  }

  renderBriefing() {
    this.briefing?.render({ cards: this.cards ?? [], questions: Array.from(this.questionRows.values(), entry => entry.question) });
  }

  close() {
    this.events.abort();
    this.briefing?.close();
    this.questionRows.clear();
    for (const list of this.root.querySelectorAll('ul')) list.replaceChildren();
    for (const form of this.root.querySelectorAll('form')) {
      form.reset();
      form.querySelector('fieldset').disabled = false;
      form.querySelector('button').disabled = false;
    }
    this.root.querySelector('#questions-section').hidden = true;
    for (const details of this.root.querySelectorAll('details')) details.open = false;
  }
}
