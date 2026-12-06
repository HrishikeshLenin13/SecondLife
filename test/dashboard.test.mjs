import test from 'node:test';
import assert from 'node:assert/strict';
import { Broker } from '../src/broker.mjs';
import { Dashboard } from '../src/dashboard.mjs';

const fails = code => error => error.status === code;
const task = { title: 'Tests', state: 'running' };
const prompt = { question: 'Pick a report', choices: ['Full', 'Summary'] };

test('independent task runs accept ordered updates and preserve legacy titles', () => {
  let now = 0;
  const board = new Dashboard('board', () => ++now);
  board.publish(task);
  board.publish({ ...task, taskId: 'first', sequence: 0 });
  board.publish({ ...task, taskId: 'second', sequence: 0 });
  board.publish({ ...task, taskId: 'first', sequence: 2, title: 'All tests', state: 'done' });
  const final = structuredClone(board.snapshot().cards);
  for (const sequence of [0, 1, 2]) {
    assert.equal(board.publish({ ...task, taskId: 'first', sequence }).state, 'done');
  }
  assert.deepEqual(board.snapshot().cards, final);
  assert.throws(() => board.publish({ ...task, taskId: 'first' }), fails(409));
  board.publish({ ...task, state: 'blocked' });
  assert.deepEqual(board.snapshot().cards.map(c => c.state), ['blocked', 'done', 'running']);
  for (let i = 0; i < 50; i++) board.publish({ ...task, title: 'task ' + i });
  assert.equal(board.snapshot().cards.length, 8);
  for (const fields of [{ title: '   ' }, { sequence: 0 }, { taskId: 'a b' }, { taskId: 'a', sequence: -1 }, { percent: 101 }]) {
    assert.throws(() => board.publish({ ...task, ...fields }), fails(400));
  }
});

test('a phone decision is idempotent, expires on the host clock and has bounded storage', () => {
  let now = 5;
  const board = new Dashboard('board', () => now);
  const first = board.ask({ ...prompt, requestId: 'same' });
  assert.equal(board.ask({ ...prompt, requestId: 'same' }).questionId, first.questionId);
  assert.throws(() => board.ask({ ...prompt, requestId: 'same', question: 'Other?' }), fails(409));
  for (const changes of [{ question: '' }, { choices: ['A'] }, { choices: ['A', ' A '] }, { choices: ['A', 2] }]) {
    assert.throws(() => board.ask({ ...prompt, ...changes }), fails(400));
  }
  const others = Array.from({ length: 7 }, () => board.ask(prompt));
  assert.throws(() => board.ask(prompt), fails(429));
  const reply = { questionId: first.questionId, choice: 'Full' };
  assert.throws(() => board.answer({ ...reply, choice: 'Unknown' }), fails(400));
  assert.equal(board.answer(reply).answer, 'Full');
  assert.deepEqual(board.answer(reply), board.answer(reply));
  assert.throws(() => board.answer({ ...reply, choice: 'Summary' }), fails(409));
  now = first.expiresAt;
  assert.equal(board.answer(reply).status, 'answered');
  assert.equal(board.snapshot().questions[1].status, 'expired');
  assert.throws(() => board.answer({ questionId: others[0].questionId, choice: 'Full' }), fails(410));
  board.ask(prompt);
  assert.equal(board.snapshot().questions.length, 8);
  assert.throws(() => board.answer(reply), fails(404));
});

test('approval, viewer credentials, target selection, expiry and disconnect apply to questions and tasks', () => {
  let now = 0;
  const broker = new Broker({ clock: () => now, activeMs: 500 });
  function pair() {
    const h = broker.create('dashboard');
    return { ...h, ...broker.join(h.id, h.invite) };
  }
  const a = pair(), b = pair();
  assert.throws(() => broker.localDashboard(), fails(409));
  assert.throws(() => broker.answerQuestion(a.id, a.viewerToken, {}), fails(409));
  broker.resolve(a.id, a.hostToken, true);
  const q = broker.localDashboard().ask(prompt);
  broker.resolve(b.id, b.hostToken, true);
  assert.throws(() => broker.localDashboard(), fails(409));
  const answer = { questionId: q.questionId, choice: 'Full' };
  for (const token of [a.hostToken, b.viewerToken, '']) assert.throws(() => broker.answerQuestion(a.id, token, answer), fails(403));
  assert.throws(() => broker.answerQuestion(b.id, b.viewerToken, answer), fails(404));
  assert.equal(broker.answerQuestion(a.id, a.viewerToken, answer).answer, 'Full');
  broker.close(a.id, a.hostToken);
  assert.throws(() => broker.localDashboard(a.id), fails(409));
  assert.throws(() => broker.answerQuestion(a.id, a.viewerToken, answer), fails(409));
  assert.equal(broker.localDashboard().sessionId, b.id);
  now = 501;
  assert.throws(() => broker.localDashboard(b.id), fails(409));
});


test('device checks validate the destination and retain the original submitted report on retries', () => {
  const board = new Dashboard('board', () => 100);
  const input = { question: 'Can you tap Save?', testUrl: 'https://example.org', requestId: 'test-save' };
  for (const testUrl of ['javascript:alert(1)', 'http://localhost:3000', 'https://u:p@example.org']) {
    assert.throws(() => board.ask({ ...input, testUrl }), fails(400));
  }
  const sent = board.ask(input);
  assert.deepEqual(board.ask(input), sent);
  assert.throws(() => board.ask({ ...input, testUrl: 'https://example.org/other' }), fails(409));
  const reply = { questionId: sent.questionId, choice: 'Fail' };
  assert.throws(() => board.answer(reply), fails(400));
  const result = board.answer({ ...reply, observation: { width: 390, height: 844, note: 'Clipped' } });
  assert.deepEqual(result.observation, { width: 390, height: 844, note: 'Clipped', receivedAt: 100 });
  assert.deepEqual(board.answer(reply), result);
});
