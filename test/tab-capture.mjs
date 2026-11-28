// CI supplies an isolated Xvfb desktop for unattended capture of generated fixtures.
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createApp } from '../src/index.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const title = 'SecondLife capture fixture';
const app = createApp({ addresses: [] });
await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + app.address().port;
const monitor = process.argv.includes('--monitor');
if (monitor && !process.env.SECONDLIFE_ISOLATED_DISPLAY) throw new Error('Run the monitor test in a dedicated Xvfb desktop.');
let browser, appWindow;
try {
  browser = await chromium.launch({ headless: false, channel: 'chromium',
    args: monitor ? ['--auto-select-screen-capture-source'] : ['--auto-select-tab-capture-source-by-title=' + title] });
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
  await host.locator(monitor ? '#share' : '#share-tab').click();
  await host.locator('#stop').waitFor();
  if (monitor) await fixture.bringToFront();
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
  if (monitor) {
    // A separate native window covers the browser. A tab or window capture
    // would keep showing the red page and fail the receiver pixel assertion.
    appWindow = spawn('/usr/bin/python3', ['-c', [
      'import tkinter as tk',
      'window = tk.Tk()',
      'window.overrideredirect(True)',
      'window.geometry(f"{window.winfo_screenwidth()}x{window.winfo_screenheight()}+0+0")',
      'window.configure(bg="#00ff00")',
      'window.lift()',
      'window.mainloop()',
    ].join('\n')], { stdio: 'inherit' });
  } else {
    await fixture.evaluate(() => { document.body.style.background = 'rgb(0,255,0)'; });
  }
  await waitForColor(1);
  assert.equal(await host.locator('video').evaluate(el => el.srcObject.getVideoTracks()[0].getSettings().displaySurface), monitor ? 'monitor' : 'browser');
  await host.locator('#source-label').getByText(monitor ? /entire display/ : /one browser tab/).waitFor();
  appWindow?.kill();
  await host.bringToFront();
  await host.locator('#stop').click();
  await receiver.locator('#join-card').waitFor();
  console.log(monitor ? 'Receiver followed a switch from a browser to a separate native app on the shared monitor.' : 'Received two verified colors from a browser tab using native getDisplayMedia.');
} finally {
  appWindow?.kill();
  await browser?.close();
  await new Promise(resolve => app.close(resolve));
}
