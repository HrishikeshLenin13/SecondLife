const taskKey = task => task.taskId ?? 'title ' + task.title;

export function summarize({ cards, questions }) {
  const awaiting = questions.filter(q => q.status === 'pending');
  return {
    awaiting,
    running: cards.filter(c => c.state === 'running').length,
    blocked: cards.filter(c => c.state === 'blocked').length,
    done: cards.filter(c => c.state === 'done').length,
  };
}

const questionText = q => q.question + (/[.!?]$/.test(q.question) ? ' ' : '. ') + 'Your choices are ' + q.choices.join(', ') + '.';
const quantified = (count, singular, plural) => count + ' ' + (count === 1 ? singular : plural);

export function briefing(snapshot) {
  const { awaiting, running, blocked, done } = summarize(snapshot);
  const stats = [
    running && quantified(running, 'task running', 'tasks running'),
    blocked && quantified(blocked, 'task blocked', 'tasks blocked'),
    done && quantified(done, 'task complete', 'tasks complete'),
  ].filter(Boolean).join(', ');
  const question = awaiting.at(-1);
  return [
    question && quantified(awaiting.length, 'question awaiting your answer.', 'questions awaiting your answer.'),
    question && questionText(question),
    stats ? stats + '.' : 'No task updates yet.',
  ].filter(Boolean).join(' ');
}

export function spokenUpdate(before, after) {
  // Use the prior snapshot even while muted, so enabling speech does not play a backlog.
  if (!before) return null;
  const seen = new Set(before.questions.map(q => q.questionId));
  const questions = after.questions.filter(q => q.status === 'pending' && !seen.has(q.questionId));
  if (questions.length) {
    const newest = questions.at(-1);
    return {
      text: quantified(questions.length, 'new question.', 'new questions.') + ' ' + questionText(newest),
      questionId: newest.questionId,
    };
  }
  const states = new Map(before.cards.map(c => [taskKey(c), c.state]));
  const changes = after.cards.filter(c => ['blocked', 'done'].includes(c.state) && c.state !== states.get(taskKey(c)));
  const task = changes.find(c => c.state === 'blocked') || changes[0];
  if (!task) return null;
  const extra = changes.length - 1;
  return { text: task.title + (task.state === 'blocked' ? ' is blocked.' : ' is complete.') +
    (extra ? ' ' + quantified(extra, 'other task changed.', 'other tasks changed.') : '') };
}

export class DashboardBriefing {
  constructor(root, signal) {
    this.pageTitle = document.title;
    this.readButton = root.querySelector('#read-briefing');
    this.announceButton = root.querySelector('#speak-updates');
    this.message = root.querySelector('#briefing-status');
    this.summary = root.querySelector('#briefing-summary');
    this.snapshot = null;
    this.online = true;
    this.awaitingSnapshot = true;
    this.announcing = false;
    this.active = null;
    this.next = null;
    const options = { signal };
    this.readButton.addEventListener('click', () => {
      if (this.snapshot && this.online) this.speak(briefing(this.snapshot), true);
    }, options);
    this.announceButton.addEventListener('click', () => {
      this.announcing = !this.announcing;
      this.announceButton.setAttribute('aria-pressed', String(this.announcing));
      if (this.announcing) this.speak('Spoken updates on.', true);
      else this.stop();
    }, options);
    window.speechSynthesis?.addEventListener('voiceschanged', () => this.syncControls(), options);
    this.syncControls();
  }

  voice() {
    if (typeof window.SpeechSynthesisUtterance !== 'function') return undefined;
    return window.speechSynthesis?.getVoices().find(voice => voice.localService && /^en(?:[-_]|$)/i.test(voice.lang));
  }

  syncControls() {
    const voice = this.voice();
    if (!voice) {
      this.announcing = false;
      this.announceButton.setAttribute('aria-pressed', 'false');
      this.stop();
    }
    this.readButton.disabled = !voice || !this.online || this.awaitingSnapshot;
    this.announceButton.disabled = !voice || !this.online || this.awaitingSnapshot;
    const text = voice ? '' : 'Spoken briefings require an on-device English voice.';
    if (this.message.textContent !== text) this.message.textContent = text;
  }

  setOnline(online) {
    if (online === this.online) return;
    this.online = online;
    // Defer enabling manual speech to the next snapshot after a reconnect.
    if (!online) {
      this.stop();
      this.awaitingSnapshot = true;
      this.readButton.disabled = true;
      this.announceButton.disabled = true;
      this.summary.textContent = 'Reconnecting to host…';
      document.title = 'Reconnecting · SecondLife';
    }
  }

  render(snapshot) {
    if (!this.online) return;
    // The first poll after reconnect is a fresh baseline, not a speech backlog.
    const update = this.awaitingSnapshot ? null : spokenUpdate(this.snapshot, snapshot);
    const refreshControls = this.awaitingSnapshot;
    this.awaitingSnapshot = false;
    this.snapshot = snapshot;
    const summary = summarize(snapshot);
    const label = summary.awaiting.length ? quantified(summary.awaiting.length, 'question needs your answer', 'questions need your answer') :
      summary.blocked ? quantified(summary.blocked, 'task blocked', 'tasks blocked') :
      summary.running ? quantified(summary.running, 'task running', 'tasks running') :
      summary.done ? quantified(summary.done, 'task completed', 'tasks completed') : 'Standing by for tasks';
    if (this.summary.textContent !== label) this.summary.textContent = label;
    const title = summary.awaiting.length ? '(' + summary.awaiting.length + ') ' + this.pageTitle : this.pageTitle;
    if (document.title !== title) document.title = title;
    if (refreshControls) this.syncControls();
    if (this.announcing && update) {
      if (!this.active) this.speak(update.text);
      else if (!this.next?.questionId || update.questionId) this.next = update;
    }
  }

  speak(text, interrupt = false) {
    if (interrupt) this.stop();
    const voice = this.voice();
    if (!voice || !this.online) return;
    const speech = new window.SpeechSynthesisUtterance(text);
    speech.voice = voice;
    speech.lang = voice.lang;
    this.active = speech;
    this.message.textContent = '';
    const finish = failed => {
      if (this.active !== speech) return;
      this.active = null;
      clearTimeout(this.timer);
      if (failed) {
        this.announcing = false;
        this.announceButton.setAttribute('aria-pressed', 'false');
        this.next = null;
        this.message.textContent = 'Speech could not play. Try Read briefing again.';
        return;
      }
      const next = this.next;
      this.next = null;
      if (this.announcing && next && (!next.questionId ||
        this.snapshot.questions.some(q => q.questionId === next.questionId && q.status === 'pending'))) this.speak(next.text);
    };
    speech.onend = () => finish(false);
    speech.onerror = () => finish(true);
    this.timer = setTimeout(() => { finish(true); window.speechSynthesis.cancel(); }, 30000);
    try { window.speechSynthesis.speak(speech); }
    catch { finish(true); }
  }

  stop() {
    const active = this.active;
    this.active = null;
    this.next = null;
    clearTimeout(this.timer);
    if (active) window.speechSynthesis.cancel();
  }

  close() {
    this.stop();
    this.announceButton.setAttribute('aria-pressed', 'false');
    this.message.textContent = '';
    this.summary.textContent = '';
    document.title = this.pageTitle;
  }
}
