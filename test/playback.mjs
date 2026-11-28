// Exercise the receiver's normal UI with two different browser engines.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { createApp } from '../src/index.mjs';
const { chromium, firefox, webkit } = createRequire(import.meta.url)('playwright');
const receiverEngine = { firefox, webkit }[process.env.RECEIVER_BROWSER];
if (!receiverEngine) throw new Error('Set RECEIVER_BROWSER to firefox or webkit.');
const server = createApp({ addresses: [] });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
let hostBrowser, deviceBrowser;
try {
  hostBrowser = await chromium.launch({ channel: 'chromium' });
  deviceBrowser = await receiverEngine.launch();
  const host = await hostBrowser.newPage();
  const device = await deviceBrowser.newPage();
  for (const [name, page] of [['host', host], ['receiver', device]]) {
    page.on('pageerror', error => console.log(name + ': ' + error.message));
    await page.addInitScript(() => {
      const Original = window.RTCPeerConnection;
      window.__testPeers = [];
      window.RTCPeerConnection = class extends Original {
        constructor(...args) { super(...args); window.__testPeers.push(this); }
      };
    });
  }
  await host.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 320; canvas.height = 240;
      const ctx = canvas.getContext('2d');
      let frame = 0;
      const timer = setInterval(() => {
        ctx.fillStyle = frame++ % 2 ? 'blue' : 'yellow'; ctx.fillRect(0, 0, 320, 240);
      }, 100);
      const stream = canvas.captureStream(10);
      stream.getVideoTracks()[0].addEventListener('ended', () => clearInterval(timer));
      return stream;
    };
  });
  await host.goto(base + '/host');
  const compat = process.env.RECEIVER_BROWSER === 'webkit';
  if (compat) await host.locator('#capability').selectOption('display-compat');
  await host.locator('#create').click();
  await host.locator('#invite-panel').waitFor();
  await device.goto(await host.locator('#invite').inputValue());
  await device.locator('#join').click();
  await host.locator('#approval').waitFor();
  assert.equal(await host.locator('#code').textContent(), await device.locator('#viewer-code').textContent());
  await host.locator('#approve').click();
  await host.locator('#share').click();
  await device.waitForFunction(compat => {
    if (compat) {
      const image = document.querySelector('#frame-image');
      return !image.hidden && image.complete && image.naturalWidth === 320;
    }
    const player = document.querySelector('video');
    return player.currentTime > 0 && player.videoWidth === 320;
  }, compat, { timeout: 30000 }).catch(async error => {
    for (const [name, page] of [['host', host], ['receiver', device]]) {
      console.log(name, await page.evaluate(async () => {
        const v = document.querySelector('video');
        const connections = await Promise.all(window.__testPeers.map(async p => {
          const stats = await p.getStats();
          return { connection: p.connectionState, ice: p.iceConnectionState,
            signaling: p.signalingState, gathering: p.iceGatheringState,
            reports: [...stats.values()].filter(s => ['inbound-rtp', 'outbound-rtp', 'candidate-pair', 'codec'].includes(s.type)).map(s => ({
              type: s.type, state: s.state, bytesReceived: s.bytesReceived, bytesSent: s.bytesSent,
              framesDecoded: s.framesDecoded, framesEncoded: s.framesEncoded, mimeType: s.mimeType
            }))
          };
        }));
        return { status: [...document.querySelectorAll('[role=status]')].map(el => el.textContent),
          time: v.currentTime, width: v.videoWidth, paused: v.paused, muted: v.muted, connections };
      }));
    }
    throw error;
  });
  await device.locator('#disconnect').click();
  await host.locator('#create:enabled').waitFor();
  console.log('Paired, received display and disconnected with ' + process.env.RECEIVER_BROWSER + (compat ? ' (JPEG compatibility mode)' : ' (WebRTC)'));
} finally {
  await deviceBrowser?.close();
  await hostBrowser?.close();
  await new Promise(resolve => server.close(resolve));
}
