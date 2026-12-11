import { createServer as httpServer } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { createInterface } from 'node:readline';
import { readFile } from 'node:fs/promises';
import { networkInterfaces, release } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { parseArgs, promisify } from 'node:util';
import { Broker, BrokerError } from './broker.mjs';
import { track, trackUsage } from './track.mjs';

const packageManifest = new URL('../package.json', import.meta.url);

const publicDir = new URL('../public/', import.meta.url);
const assets = new Map([
  ['/host', ['host.html', 'text/html; charset=utf-8']],
  ['/view', ['view.html', 'text/html; charset=utf-8']],
  ['/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
  ['/compat.mjs', ['compat.mjs', 'text/javascript; charset=utf-8']],
  ['/briefing.mjs', ['briefing.mjs', 'text/javascript; charset=utf-8']],
  ['/task-dashboard.mjs', ['task-dashboard.mjs', 'text/javascript; charset=utf-8']],
  ['/desk.mjs', ['desk.mjs', 'text/javascript; charset=utf-8']],
  ['/files.mjs', ['files.mjs', 'text/javascript; charset=utf-8']],
  ['/controls.mjs', ['controls.mjs', 'text/javascript; charset=utf-8']],
  ['/peer.mjs', ['peer.mjs', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/vendor/qrcode.mjs', ['vendor/qrcode.mjs', 'text/javascript; charset=utf-8']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']],
]);
const loopback = (address) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);

export function localAddresses(getInterfaces = networkInterfaces) {
  let interfaces;
  try {
    interfaces = getInterfaces();
  } catch (error) {
    console.warn('Could not list network addresses:', error.message);
    return [];
  }
  return [...new Set(Object.values(interfaces).flat()
    .filter((item) => item?.family === 'IPv4' && !item.internal)
    .map((item) => item.address))];
}

const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
};

async function readBounded(req, limit) {
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) throw new BrokerError(413, 'Request too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function body(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new BrokerError(415, 'JSON body required.');
  }
  const bytes = await readBounded(req, 80_000);
  try {
    const parsed = JSON.parse(bytes.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch { throw new BrokerError(400, 'Invalid JSON.'); }
}

function hostAllowed(value, port, addresses, secure) {
  if (typeof value !== 'string') return false;
  return ['localhost', '127.0.0.1', ...addresses].some((name) =>
    value === name + ':' + port || ((secure ? port === 443 : port === 80) && value === name));
}

async function openMacRecordingSettings() {
  const pane = Number.parseInt(release(), 10) >= 22
    ? 'com.apple.settings.PrivacySecurity.extension' : 'com.apple.preference.security';
  await promisify(execFile)('/usr/bin/open', ['x-apple.systempreferences:' + pane + '?Privacy_ScreenCapture'], { timeout: 4000 });
}

export function createApp({ broker = new Broker(), addresses = localAddresses(), tls = null, nativeDisplay = null, openRecordingSettings = null } = {}) {
  const secure = Boolean(tls);
  const protocol = secure ? 'https' : 'http';
  const handler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', req.url?.split('?')[0] === '/view' ? 'camera=(self), microphone=(self), geolocation=(), display-capture=()' : 'camera=(), microphone=(), geolocation=(), display-capture=(self)');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const port = req.socket.localPort;
      const host = req.headers.host;
      if (!hostAllowed(host, port, addresses, secure)) throw new BrokerError(400, 'Unrecognized local host.');
      const url = new URL(req.url, protocol + '://' + host);
      const pathname = url.pathname;
      const onHost = loopback(req.socket.remoteAddress) && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
      if (pathname === '/') {
        res.writeHead(302, { Location: onHost ? '/host' : '/view' });
        res.end();
        return;
      }
      if (assets.has(pathname) && req.method === 'GET') {
        if (pathname === '/host' && !onHost) throw new BrokerError(403, 'Open the host page on the host computer.');
        const [file, contentType] = assets.get(pathname);
        const data = await readFile(new URL(file, publicDir));
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(data);
        return;
      }
      if (!pathname.startsWith('/api/')) throw new BrokerError(404, 'Not found.');
      if (req.method !== 'GET' && req.method !== 'POST') throw new BrokerError(405, 'Method not allowed.');
      if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && req.headers.origin !== protocol + '://' + host)) {
        throw new BrokerError(403, 'Cross-origin requests are not allowed.');
      }
      if (req.method === 'POST' && req.headers.origin !== protocol + '://' + host) {
        throw new BrokerError(403, 'Same-origin request required.');
      }
      if (pathname === '/api/host/info' && req.method === 'GET' && onHost) {
        return json(res, 200, { addresses: addresses.map((a) => protocol + '://' + a + ':' + port), lan: req.socket.server.address().address !== '127.0.0.1', secure, ...(openRecordingSettings && { recordingSettings: true }), ...(nativeDisplay && { nativeDisplay: nativeDisplay.state }) });
      }
      if (pathname === '/api/host/recording-settings' && req.method === 'POST') {
        if (!onHost) throw new BrokerError(403, 'Open settings on the host computer.');
        if (!openRecordingSettings) throw new BrokerError(404, 'The settings shortcut is unavailable.');
        await body(req);
        try { await openRecordingSettings(); }
        catch { throw new BrokerError(503, 'Open System Settings manually using the instructions below.'); }
        return json(res, 200, { requested: true });
      }
      if (['/api/host/dashboard', '/api/host/dashboard/question', '/api/host/dashboard/answer'].includes(pathname) && req.method === 'POST') {
        if (!onHost) throw new BrokerError(403, 'Use the dashboard publisher on the host computer.');
        const data = await body(req);
        const dashboard = broker.localDashboard(data.sessionId);
        if (pathname === '/api/host/dashboard') return json(res, 200, dashboard.publish(data));
        if (pathname === '/api/host/dashboard/question') return json(res, 200, dashboard.ask(data));
        if (pathname === '/api/host/dashboard/answer') {
          if (!data.sessionId) throw new BrokerError(400, 'Supply the session ID returned with the question.');
          return json(res, 200, dashboard.describe(dashboard.findQuestion(data.questionId)));
        }
        throw new BrokerError(404, 'Endpoint not found.');
      }
      if (pathname === '/api/host/session' && req.method === 'POST' && onHost) {
        const data = await body(req);
        return json(res, 201, broker.create(data.capability));
      }
      const match = pathname.match(/^\/api\/session\/([a-f0-9]{24})\/(join|status|resolve|signal|close|frame|answer)$/);
      if (!match) throw new BrokerError(404, 'Endpoint not found.');
      const [, key, action] = match;
      if (action === 'join' && req.method === 'POST') {
        const data = await body(req);
        if (broker.get(key).capability === 'display-compat' && !secure && !onHost) {
          throw new BrokerError(403, 'Compatibility display requires trusted HTTPS over Wi-Fi.');
        }
        return json(res, 200, broker.join(key, data.invite));
      }
      const secret = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
      if (action === 'frame') {
        if (!secure && !onHost) throw new BrokerError(403, 'Compatibility display requires trusted HTTPS over Wi-Fi.');
        if (req.method === 'POST') {
          if (!onHost) throw new BrokerError(403, 'Only the local host can publish frames.');
          broker.frameSession(key, secret, 'host');
          if (req.headers['content-type'] !== 'image/jpeg') throw new BrokerError(415, 'JPEG frame required.');
          broker.setFrame(key, secret, await readBounded(req, 512 * 1024));
          res.writeHead(204); return res.end();
        }
        const frame = broker.getFrame(key, secret, Number(url.searchParams.get('after') ?? 0));
        if (!frame) { res.writeHead(204); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'X-Frame-Version': String(frame.version) });
        return res.end(frame.bytes);
      }
      if (action === 'status' && req.method === 'GET') return json(res, 200, broker.status(key, secret, Number(url.searchParams.get('cursor') ?? 0)));
      if (req.method !== 'POST') throw new BrokerError(405, 'Method not allowed.');
      const data = await body(req);
      if (action === 'resolve') {
        if (!onHost) throw new BrokerError(403, 'Approve locally on the host.');
        return json(res, 200, broker.resolve(key, secret, data.approved));
      }
      if (action === 'answer') return json(res, 200, broker.answerQuestion(key, secret, data));
      if (action === 'signal') return json(res, 200, broker.signal(key, secret, data));
      if (action === 'close') return json(res, 200, broker.close(key, secret));
      throw new BrokerError(405, 'Method not allowed.');
    } catch (err) {
      const known = err instanceof BrokerError;
      if (!known) console.error('Request failed:', err.message);
      if (!res.headersSent && !res.destroyed) json(res, known ? err.status : 500, { error: known ? err.message : 'Something went wrong.' });
      else if (!res.destroyed) res.end();
    }
  };
  const server = tls ? httpsServer(tls, handler) : httpServer(handler);
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.maxHeadersCount = 60;
  return server;
}

export async function main(args = process.argv.slice(2)) {
  if (args[0] === 'track') {
    process.exitCode = await track(args.slice(1));
    return;
  }
  const { values } = parseArgs({ args, options: {
    open: { type: 'boolean', default: false },
    extend: { type: 'boolean', default: false },
    'display-width': { type: 'string', default: '1920' },
    'display-height': { type: 'string', default: '1080' },
    lan: { type: 'boolean', default: false },
    port: { type: 'string', default: '4821' },
    'tls-cert': { type: 'string' },
    'tls-key': { type: 'string' },
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
  }});
  if (values.version) {
    const { version } = JSON.parse(await readFile(packageManifest, 'utf8'));
    console.log(version);
    return;
  }
  if (values.help) {
    console.log('Report the installed version: npm start -- --version');
    console.log('Usage: npm start -- [--open] [--lan] [--port 4821] [--tls-cert FILE --tls-key FILE] [--extend --display-width 1920 --display-height 1080]');
    console.log(trackUsage);
    return;
  }
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be between 1 and 65535.');
  if (Boolean(values['tls-cert']) !== Boolean(values['tls-key'])) throw new Error('Use both --tls-cert and --tls-key.');
  const tls = values['tls-cert'] ? {
    cert: await readFile(values['tls-cert']), key: await readFile(values['tls-key']),
  } : null;
  const nativeDisplay = values.extend ? { state: 'starting' } : null;
  let helperPath = null;
  const width = Number(values['display-width']);
  const height = Number(values['display-height']);
  if (values.extend) {
    if (!Number.isInteger(width) || width < 640 || width > 4096 ||
        !Number.isInteger(height) || height < 360 || height > 4096) {
      throw new Error('Display dimensions must be integers in the supported range (640–4096 × 360–4096).');
    }
    if (process.platform === 'darwin') {
      helperPath = fileURLToPath(new URL('../secondlife-display', import.meta.url));
    } else {
      nativeDisplay.state = 'unavailable';
      console.warn('The virtual monitor requires Apple Silicon macOS. You can share an existing screen.');
    }
  }
  const addresses = values.lan ? localAddresses() : [];
  const server = createApp({ addresses, tls, nativeDisplay,
    openRecordingSettings: process.platform === 'darwin' ? openMacRecordingSettings : null,
  });
  server.once('error', err => {
    console.error(err.code === 'EADDRINUSE' ? 'Port ' + port + ' is in use. Choose a different --port.' : err.message);
    process.exitCode = 1;
  });
  let display = null;
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    if (display && !display.killed) display.kill('SIGTERM');
    server.close();
    server.closeAllConnections?.();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  process.once('exit', () => { if (display && !display.killed) display.kill('SIGTERM'); });
  server.listen(port, values.lan ? '0.0.0.0' : '127.0.0.1', () => {
    const protocol = tls ? 'https' : 'http';
    console.log('\n  SecondLife  •  Local hardware sharing');
    const url = protocol + '://localhost:' + port + '/host';
    console.log('  Host: ' + url);
    if (helperPath) {
      display = spawn(helperPath, ['-width', String(width), '-height', String(height)], { stdio: ['ignore', 'pipe', 'inherit'] });
      const output = createInterface({ input: display.stdout });
      output.on('line', line => {
        if (/^SecondLife monitor \d+ is active \(/.test(line)) nativeDisplay.state = 'active';
        console.log(line);
      });
      display.once('error', error => console.error('Virtual monitor:', error.message));
      // close follows either a spawn error or an exit, after stdout has drained.
      display.once('close', () => {
        display = null;
        nativeDisplay.state = 'unavailable';
        if (!stopping) console.warn('Virtual monitor unavailable. The host is running. Pair a device to share an existing screen.');
      });
    }
    if (values.open) {
      const opener = { darwin: 'open', win32: 'explorer.exe', linux: 'xdg-open' }[process.platform];
      if (opener) {
        const child = spawn(opener, [url], { stdio: 'ignore', detached: true });
        child.on('error', () => console.log('Open the printed host URL in a browser.'));
        child.unref();
      }
    }
    if (values.lan) {
      console.log('  Receivers: ' + (addresses.map((a) => protocol + '://' + a + ':' + port + '/view').join(', ') || 'No LAN IPv4 address found'));
      if (!tls) console.log('  Use only on a trusted private network; HTTP signaling is not authenticated against network interception.');
    } else console.log('  Loopback only. Restart with --lan to pair another device.');
    console.log('\n  Press Ctrl+C to stop.\n');
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => { console.error(err.message); process.exitCode = 1; });
}
