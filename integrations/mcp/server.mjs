import { setTimeout as delay } from 'node:timers/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { dashboardClient } from '../../src/dashboard-client.mjs';

const dashboard = dashboardClient();
const server = new McpServer({ name: 'secondlife-dashboard', version: '1.1.0' });
const sessionId = z.string().regex(/^[a-f0-9]{24}$/);
const destination = sessionId.optional().describe('ID shown on the host. Required when multiple dashboards are approved.');
const key = z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/);
function result(handler) {
  return async (input, context) => {
    try { return { content: [{ type: 'text', text: JSON.stringify(await handler(input, context)) }] }; }
    catch (error) { return { isError: true, content: [{ type: 'text', text: error.message }] }; }
  };
}
server.registerTool('publish_task', {
  description: 'Post progress to a paired dashboard. Reuse a taskId across updates to the same job. Without an ID, the title identifies the card.',
  inputSchema: {
    sessionId: destination, taskId: key.optional(), title: z.string().trim().min(1).max(80),
    state: z.enum(['running', 'done', 'blocked']), detail: z.string().max(320).optional(),
    percent: z.number().int().min(0).max(100).optional(),
  },
}, result(card => dashboard.publish(card)));

server.registerTool('ask_on_device', {
  description: 'Show a question with two to four choices on an approved phone. Returns immediately. Pass the returned sessionId and questionId to get_device_answer. Reuse a requestId when retrying the same question.',
  inputSchema: { sessionId: destination, requestId: key.optional(), question: z.string().trim().min(1).max(240),
    choices: z.array(z.string().trim().min(1).max(80)).min(2).max(4) },
}, result(input => dashboard.ask(input)));

server.registerTool('request_device_check', {
  description: 'Ask a human to test a phone-reachable web app on the paired device. Read the result and observation using get_device_answer.',
  inputSchema: { sessionId: destination, requestId: key.optional(), testUrl: z.string().url().max(2048),
    question: z.string().trim().min(1).max(240) },
}, result(input => dashboard.ask(input)));

server.registerTool('get_device_answer', {
  description: 'Read the human selection. Status is pending, answered, or expired. A pending or expired question supplies no decision.',
  inputSchema: { sessionId, questionId: z.string().uuid(), waitSeconds: z.number().int().min(0).max(15).optional() },
}, result(async ({ sessionId, questionId, waitSeconds = 0 }, { signal }) => {
  const deadline = performance.now() + waitSeconds * 1000;
  let answer = await dashboard.readAnswer({ sessionId, questionId });
  while (answer.status === 'pending' && performance.now() < deadline) {
    await delay(Math.min(700, deadline - performance.now()), undefined, { signal });
    answer = await dashboard.readAnswer({ sessionId, questionId });
  }
  return answer;
}));

await server.connect(new StdioServerTransport());
