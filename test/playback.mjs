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
  await host.locator('#create').click();
  await host.locator('#invite-panel').waitFor();
  await device.goto(await host.locator('#invite').inputValue());
  await device.locator('#join').click();
  await host.locator('#approval').waitFor();
  assert.equal(await host.locator('#code').textContent(), await device.locator('#viewer-code').textContent());
  await host.locator('#approve').click();
  await host.locator('#share').click();
  await device.waitForFunction(() => {
    const player = document.querySelector('video');
    return player.currentTime > 0 && player.videoWidth === 320;
  }, undefined, { timeout: 30000 });
  await device.locator('#disconnect').click();
  await host.locator('#create:enabled').waitFor();
  console.log('Paired, decoded video and disconnected with ' + process.env.RECEIVER_BROWSER);
} finally {
  await deviceBrowser?.close();
  await hostBrowser?.close();
  await new Promise(resolve => server.close(resolve));
}
