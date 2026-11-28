// Run in an isolated desktop on CI. Only the tab with the fixture title is selected.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createApp } from '../src/index.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const title = 'SecondLife capture fixture';
const app = createApp({ addresses: [] });
await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + app.address().port;
let browser;
try {
  browser = await chromium.launch({ headless: false, channel: 'chromium',
    args: ['--auto-select-tab-capture-source-by-title=' + title] });
  const context = await browser.newContext();
  const fixture = await context.newPage();
  await fixture.route(base + '/capture-fixture', route => route.fulfill({ contentType: 'text/html',
    body: '<title>' + title + '</title><body style="background:rgb(255,0,0)"></body>' }));
  await fixture.goto(base + '/capture-fixture');
  const host = await context.newPage();
  const receiver = await context.newPage();
  await host.goto(base + '/host');
  await host.locator('#create').click();
  await host.locator('#invite-panel').waitFor();
  await receiver.goto(await host.locator('#invite').inputValue());
  await receiver.locator('#join').click();
  await host.bringToFront();
  await host.locator('#approve').click();
  await host.locator('#share-tab').click();
  const waitForColor = channel => receiver.waitForFunction(index => {
    const video = document.querySelector('video');
    if (!video.videoWidth || !video.videoHeight) return false;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, video.videoWidth >> 1, video.videoHeight >> 1, 1, 1, 0, 0, 1, 1);
    const rgb = ctx.getImageData(0, 0, 1, 1).data;
    return rgb[index] > 180 && rgb[(index + 1) % 3] < 80 && rgb[(index + 2) % 3] < 80;
  }, channel, { timeout: 25000 });
  await waitForColor(0);
  await fixture.evaluate(() => { document.body.style.background = 'rgb(0,255,0)'; });
  await waitForColor(1);
  assert.equal(await host.locator('video').evaluate(el => el.srcObject.getVideoTracks()[0].getSettings().displaySurface), 'browser');
  await host.locator('#stop').click();
  await receiver.locator('#join-card').waitFor();
  console.log('Received two verified colors from a browser tab using native getDisplayMedia.');
} finally {
  await browser?.close();
  await new Promise(resolve => app.close(resolve));
}
