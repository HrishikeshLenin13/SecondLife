import { randomUUID } from 'node:crypto';
import { BrokerError } from './broker-error.mjs';

const maxCards = 8;
const maxQuestions = 8;
const questionLifetime = 10 * 60_000;
const identifier = /^[A-Za-z0-9_.:-]{1,80}$/;

function validText(value, max) {
  return typeof value === 'string' && value.length <= max && value.trim().length > 0;
}

function validId(value) {
  return typeof value === 'string' && identifier.test(value);
}

// One instance belongs to exactly one approved dashboard session.
export class Dashboard {
  constructor(sessionId, clock) {
    this.sessionId = sessionId;
    this.clock = clock;
    this.cards = [];
    this.questions = [];
  }

  publish({ title, state, detail = '', percent, taskId, sequence }) {
    if (!validText(title, 80) || !['running', 'done', 'blocked'].includes(state) ||
        typeof detail !== 'string' || detail.length > 320 ||
        (percent !== undefined && (!Number.isInteger(percent) || percent < 0 || percent > 100))) {
      throw new BrokerError(400, 'Use a task name, running/done/blocked, and optional detail (320 characters) or percent (0–100).');
    }
    if (taskId !== undefined && !validId(taskId)) throw new BrokerError(400, 'Invalid task ID.');
    if (sequence !== undefined && (!taskId || !Number.isSafeInteger(sequence) || sequence < 0)) {
      throw new BrokerError(400, 'A sequenced update requires a task ID and a nonnegative sequence number.');
    }

    title = title.trim();
    const previous = this.cards.find(c => taskId === undefined ? c.taskId === undefined && c.title === title : c.taskId === taskId);
    if (previous?.sequence !== undefined) {
      if (sequence === undefined) throw new BrokerError(409, 'This task is managed by a sequenced publisher.');
      if (sequence <= previous.sequence) return this.receipt(previous);
    }
    const card = { title, state, detail, percent, taskId, sequence, updatedAt: this.clock() };
    this.cards = [card, ...this.cards.filter(c => c !== previous)].slice(0, maxCards);
    return this.receipt(card);
  }

  receipt({ title, state, taskId }) {
    return { sessionId: this.sessionId, taskId, title, state };
  }

  ask({ question, choices, requestId, testUrl }) {
    if (testUrl !== undefined) {
      let url;
      try { url = new URL(testUrl); } catch {}
      if (typeof testUrl !== 'string' || testUrl.length > 2048 || !url ||
          !['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
          /^(localhost\.?|127\.|0\.0\.0\.0$|\[::1\]$)/i.test(url.hostname)) {
        throw new BrokerError(400, 'Use a phone-reachable HTTP or HTTPS address without embedded credentials.');
      }
      testUrl = url.href;
      choices = ['Pass', 'Fail', 'Could not test'];
    }
    if (!validText(question, 240) || !Array.isArray(choices) || choices.length < 2 || choices.length > 4 ||
        choices.some(label => !validText(label, 80))) {
      throw new BrokerError(400, 'Supply a question (up to 240 characters) and two to four distinct choices (up to 80 characters each).');
    }
    question = question.trim();
    choices = choices.map(label => label.trim());
    if (new Set(choices).size !== choices.length) throw new BrokerError(400, 'Choice labels must be distinct.');
    if (requestId !== undefined) {
      if (!validId(requestId)) throw new BrokerError(400, 'Invalid request ID.');
      const existing = this.questions.find(q => q.requestId === requestId);
      if (existing) {
        if (existing.testUrl !== testUrl || existing.question !== question || JSON.stringify(existing.choices) !== JSON.stringify(choices)) {
          throw new BrokerError(409, 'That request ID already belongs to a different question.');
        }
        return this.describe(existing);
      }
    }
    if (this.questions.length >= maxQuestions) {
      const oldestFinished = this.questions.findIndex(q => q.answer !== null || q.expiresAt <= this.clock());
      if (oldestFinished < 0) throw new BrokerError(429, 'Eight questions are awaiting replies. Wait for a reply or expiry.');
      this.questions.splice(oldestFinished, 1);
    }
    const record = { questionId: randomUUID(), requestId, question, choices, testUrl, answer: null, expiresAt: this.clock() + questionLifetime };
    this.questions.push(record);
    return this.describe(record);
  }

  findQuestion(questionId) {
    const record = this.questions.find(q => q.questionId === questionId);
    if (!record) throw new BrokerError(404, 'This question is no longer on this dashboard.');
    return record;
  }

  describe({ questionId, question, choices, answer, expiresAt, testUrl, observation }) {
    const status = answer !== null ? 'answered' : this.clock() >= expiresAt ? 'expired' : 'pending';
    return { sessionId: this.sessionId, questionId, question, choices, status, answer, expiresAt, ...(testUrl && { testUrl, observation }) };
  }

  answer({ questionId, choice, observation }) {
    const record = this.findQuestion(questionId);
    if (!record.choices.includes(choice)) throw new BrokerError(400, 'Choose one of the displayed answers.');
    if (record.answer === null) {
      if (record.expiresAt <= this.clock()) throw new BrokerError(410, 'Question expired.');
      if (record.testUrl) {
        const { width, height, note } = observation || {};
        if (![width, height].every(n => Number.isSafeInteger(n) && n > 0 && n <= 32768) ||
            typeof note !== 'string' || note.length > 500) {
          throw new BrokerError(400, 'Include the receiver viewport and a note of up to 500 characters.');
        }
        record.observation = { width, height, note: note.trim(), receivedAt: this.clock() };
      }
      record.answer = choice;
    } else if (record.answer !== choice) {
      throw new BrokerError(409, 'This question already has a reply.');
    }
    return this.describe(record);
  }

  snapshot() {
    return { cards: this.cards, questions: this.questions.map(q => this.describe(q)), dashboardTime: this.clock() };
  }
}
