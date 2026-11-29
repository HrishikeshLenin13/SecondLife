import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const origin = new URL(process.env.SECONDLIFE_ORIGIN || 'http://127.0.0.1:4821');
if (!['127.0.0.1', 'localhost'].includes(origin.hostname) || !['http:', 'https:'].includes(origin.protocol) ||
    origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
  throw new Error('SECONDLIFE_ORIGIN must be a local SecondLife host origin.');
}

const server = new McpServer({ name: 'secondlife-dashboard', version: '1.0.0' });
server.registerTool('publish_task', {
  description: 'Show a task update on an approved SecondLife dashboard. Reusing the same title updates its card. Updates appear on the paired screen.',
  inputSchema: {
    title: z.string().trim().min(1).max(80),
    state: z.enum(['running', 'done', 'blocked']),
    detail: z.string().max(320).optional(),
    percent: z.number().int().min(0).max(100).optional(),
    sessionId: z.string().regex(/^[a-f0-9]{24}$/).optional().describe('Session ID shown on the host. Required if multiple dashboards are approved.'),
  },
}, async (card) => {
  try {
    const response = await fetch(new URL('/api/host/dashboard', origin), {
      method: 'POST',
      headers: { Origin: origin.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(card),
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Dashboard unavailable.');
    return { content: [{ type: 'text', text: 'Posted ' + result.title + ' (' + result.state + ').' }] };
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error.message + ' Check that your local SecondLife host is running.' }] };
  }
});
await server.connect(new StdioServerTransport());
