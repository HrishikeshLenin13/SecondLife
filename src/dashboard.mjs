import { BrokerError } from './broker.mjs';

export function publishCard(broker, { sessionId, title, state, detail = '', percent }) {
  if (typeof title !== 'string' || !title.trim() || title.length > 80 ||
      !['running', 'done', 'blocked'].includes(state) ||
      typeof detail !== 'string' || detail.length > 320 ||
      (percent !== undefined && (!Number.isInteger(percent) || percent < 0 || percent > 100))) {
    throw new BrokerError(400, 'Use a title (1–80 characters), running/done/blocked, and optional detail (320 characters) or percent (0–100).');
  }
  broker.sweep();
  const active = [...broker.sessions.values()].filter(s => s.capability === 'dashboard' && s.state === 'approved');
  const session = sessionId === undefined && active.length === 1 ? active[0] : active.find(s => s.id === sessionId);
  if (!session) throw new BrokerError(409, active.length > 1 ? 'Choose a session ID from the host dashboard.' : 'Pair and approve the selected task dashboard first.');
  title = title.trim();
  const cards = session.cards ?? [];
  const card = { title, state, detail, percent, updatedAt: broker.clock() };
  session.cards = [card, ...cards.filter(c => c.title !== title)].slice(0, 8);
  return { title, state };
}
