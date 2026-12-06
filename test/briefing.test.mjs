import test from 'node:test';
import assert from 'node:assert/strict';
import { briefing, spokenUpdate } from '../public/briefing.mjs';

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
