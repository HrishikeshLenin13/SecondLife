import test from 'node:test';
import assert from 'node:assert/strict';
import { briefing, DashboardBriefing, spokenUpdate } from '../public/briefing.mjs';

const q = { questionId: 'q1', status: 'pending', question: 'Which report?', choices: ['Summary', 'Details'] };
const running = { taskId: 'a', title: 'Build', state: 'running' };
const done = { ...running, state: 'done' };
const empty = { cards: [], questions: [] };
const snapshot = (cards, questions = []) => ({ cards, questions });

test('briefing reads current counts and the newest unanswered question only', () => {
  const board = snapshot([running, { ...done, taskId: 'b' }], [q,
    { ...q, questionId: 'old', status: 'answered', question: 'Old prompt' }]);
  assert.equal(briefing(board), '1 question awaiting your answer. Which report? Your choices are Summary, Details. 1 task running, 1 task complete.');
  assert.equal(briefing(empty), 'No task updates yet.');
});

test('announcements ignore backlogs, progress, repeated polls and answered questions', () => {
  const after = snapshot([done], [q]);
  assert.equal(spokenUpdate(null, after), null);
  assert.equal(spokenUpdate(after, after), null);
  assert.equal(spokenUpdate(snapshot([running]), snapshot([{ ...running, percent: 60 }])), null);
  assert.equal(spokenUpdate(empty, snapshot([], [{ ...q, status: 'answered' }])), null);
  assert.deepEqual(spokenUpdate(snapshot([running]), after), {
    text: '1 new question. Which report? Your choices are Summary, Details.', questionId: 'q1',
  });
});

test('new terminal states alert once per task and prioritize failures when several change', () => {
  const blocked = { ...running, taskId: 'b', state: 'blocked' };
  const after = snapshot([done, blocked]);
  assert.deepEqual(spokenUpdate(snapshot([running]), after), { text: 'Build is blocked. 1 other task changed.' });
  assert.equal(spokenUpdate(after, snapshot([blocked, { ...done, detail: '5 passed' }])), null);
});


test('reconnection refreshes the visible briefing without replaying missed speech', t => {
  const voice = { localService: true, lang: 'en-US' };
  const spoken = [];
  const elements = new Map();
  const root = { querySelector(id) {
    if (!elements.has(id)) elements.set(id, { addEventListener() {}, setAttribute() {} });
    return elements.get(id);
  } };
  const doc = { title: 'SecondLife' };
  const win = {
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: {
      getVoices: () => [voice],
      speak(speech) { spoken.push(speech.text); speech.onend(); },
      addEventListener() {},
      cancel() {},
    },
  };
  const originals = Object.getOwnPropertyDescriptors(globalThis);
  Object.defineProperties(globalThis, {
    document: { configurable: true, value: doc },
    window: { configurable: true, value: win },
  });
  t.after(() => {
    for (const key of ['document', 'window']) {
      if (originals[key]) Object.defineProperty(globalThis, key, originals[key]);
      else delete globalThis[key];
    }
  });
  const player = new DashboardBriefing(root, new AbortController().signal);
  player.render(empty);
  player.announcing = true;
  player.setOnline(false);
  player.setOnline(true);
  player.syncControls(); // A voiceschanged event may arrive before the next poll.
  assert.equal(elements.get('#read-briefing').disabled, true);
  player.render(snapshot([done], [q]));
  assert.equal(elements.get('#read-briefing').disabled, false);
  assert.equal(doc.title, '(1) SecondLife');
  assert.deepEqual(spoken, []);
  player.render(snapshot([done], [q, { ...q, questionId: 'new', question: 'Next action?' }]));
  assert.deepEqual(spoken, ['1 new question. Next action? Your choices are Summary, Details.']);
  player.close();
});
