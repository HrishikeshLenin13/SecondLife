// Exercise the receiver's normal UI with two different browser engines.
import { checkDashboard } from './dashboard-flow.mjs';
import { checkDeskBoard } from './desk-flow.mjs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { createApp } from '../src/index.mjs';
const { chromium, firefox, webkit } = createRequire(import.meta.url)('playwright');
const engines = { chromium, firefox, webkit };
const hostName = process.env.HOST_BROWSER || 'chromium';
const receiverName = process.env.RECEIVER_BROWSER;
if (!engines[hostName] || !engines[receiverName]) throw new Error('Select a supported host and receiver browser.');
const launch = name => engines[name].launch(name === 'chromium' ? { channel: 'chromium' } : {});
let settingsRequests = 0;
const server = createApp({ addresses: [], openRecordingSettings: async () => { settingsRequests++; } });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
let hostBrowser, deviceBrowser;
try {
  hostBrowser = await launch(hostName);
  deviceBrowser = await launch(receiverName);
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
    const failures = ['NotAllowedError', 'NotReadableError', 'NotFoundError', 'InvalidStateError'];
    navigator.mediaDevices.getDisplayMedia = async () => {
      if (failures.length) throw new DOMException('Capture failed', failures.shift());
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
  let compat = receiverName === 'webkit';
  if (compat) await host.locator('#capability').selectOption('display-compat');
  await host.locator('#create').click();
  async function pairAndChoose() {
    await host.locator('#invite-panel').waitFor();
    const invitation = await host.locator('#invite').inputValue();
    await device.goto(invitation);
    await device.waitForFunction(url => document.querySelector('#invitation').value === url, invitation);
    await device.locator('#join').click();
    await host.locator('#approval').waitFor();
    assert.equal(await host.locator('#code').textContent(), await device.locator('#viewer-code').textContent());
    await host.locator('#approve').click();
    await host.locator('#share').click();
  }
  await pairAndChoose();
  for (const reason of ['Sharing was cancelled or permission was denied', 'could not read the selected screen', 'reported no capture sources', 'Bring this host tab to the front']) {
    await host.getByText(reason, { exact: false }).waitFor();
    if (reason === 'reported no capture sources') {
      assert.equal(settingsRequests, 0);
      await host.locator('#recording-settings').click();
      await host.getByText('Check the browser running this host', { exact: false }).waitFor();
      assert.equal(settingsRequests, 1);
    }
    await host.locator('#share').click();
  }
  if (hostName === 'firefox') {
    // A Mac runner may have no usable direct ICE route. Exercise the recovery
    // offered by the product if the host reports that condition.
    const outcome = await Promise.race([
      host.locator('#retry-compat').waitFor({ timeout: 45000 }).then(() => 'retry'),
      device.waitForFunction(() => document.querySelector('video').currentTime > 0 &&
        document.querySelector('video').videoWidth === 320, null, { timeout: 45000 }).then(() => 'live'),
    ]);
    if (outcome === 'retry') {
      await host.locator('#retry-compat').click();
      assert.equal(await host.locator('#capability').inputValue(), 'display-compat');
      await pairAndChoose();
      compat = true;
    }
  }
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
  if (compat) {
    // Hang one frame read until the application's request deadline aborts it.
    await device.evaluate(() => {
      const fetchOriginal = window.fetch;
      window.fixtureAborted = false;
      window.fetch = function(url, options) {
        if (String(url).includes('/frame?')) {
          window.fetch = fetchOriginal;
          return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => {
            window.fixtureAborted = true;
            reject(new DOMException('Interrupted request', 'AbortError'));
          }, { once: true }));
        }
        return fetchOriginal.call(window, url, options);
      };
    });
    await device.waitForFunction(() => window.fixtureAborted);
    const before = await device.locator('#frame-image').getAttribute('src');
    await device.waitForFunction(old => {
      const image = document.querySelector('#frame-image');
      return image.src !== old && image.complete && image.naturalWidth === 320;
    }, before);
    console.log('Compatibility frames resumed after a hung request with the same receiver.');
  }
  await device.locator('#disconnect').click();
  await host.locator('#create:enabled').waitFor();
  await checkDashboard(host, device);
  if (receiverName === 'firefox') await checkDeskBoard(host, device);
  console.log('Paired, retried capture, received display and disconnected: ' + hostName + ' to ' + receiverName + (compat ? ' (JPEG compatibility mode)' : ' (WebRTC)'));
} finally {
  await deviceBrowser?.close();
  await hostBrowser?.close();
  await new Promise(resolve => server.close(resolve));
}
