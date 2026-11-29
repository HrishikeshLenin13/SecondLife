// Local producers share the same origin restrictions and timeout policy.
export function dashboardClient(value = process.env.SECONDLIFE_ORIGIN || 'http://127.0.0.1:4821') {
  const base = new URL(value);
  if (!['localhost', '127.0.0.1'].includes(base.hostname) || !['http:', 'https:'].includes(base.protocol) ||
      base.username || base.password || base.pathname !== '/' || base.search || base.hash) {
    throw new Error('Use a loopback SecondLife origin, such as http://127.0.0.1:4821.');
  }
  async function post(path, data) {
    let response;
    try {
      response = await fetch(new URL(path, base), {
        method: 'POST', headers: { Origin: base.origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(data), redirect: 'error', signal: AbortSignal.timeout(3000),
      });
    } catch {
      throw new Error('Cannot reach SecondLife at ' + base.origin + '. Check the running host and port.');
    }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Dashboard unavailable.');
    return result;
  }
  return {
    publish: card => post('/api/host/dashboard', card),
    ask: question => post('/api/host/dashboard/question', question),
    readAnswer: handle => post('/api/host/dashboard/answer', handle),
  };
}
