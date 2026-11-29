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
let browser, receiverBrowser, appWindow;
try {
  browser = await chromium.launch({ headless: false, channel: 'chromium',
    args: monitor ? ['--auto-select-screen-capture-source'] : ['--auto-select-tab-capture-source-by-title=' + title] });
  const context = await browser.newContext();
  const fixture = await context.newPage();
  await fixture.route(base + '/capture-fixture', route => route.fulfill({ contentType: 'text/html',
    body: '<title>' + title + '</title><body style="background:rgb(255,0,0)"></body>' }));
  await fixture.goto(base + '/capture-fixture');
  const host = await context.newPage();
  // Keep the receiver visible to its own browser even when the native fixture
  // covers the entire host desktop, just as on a separate physical device.
  if (monitor) receiverBrowser = await chromium.launch({ channel: 'chromium' });
  const receiver = receiverBrowser ? await receiverBrowser.newPage() : await context.newPage();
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
    // Sample several areas so the captured pointer cannot hide the test color.
    let matches = 0;
    for (const x of [0.3, 0.5, 0.7]) {
      for (const y of [0.3, 0.5, 0.7]) {
        ctx.drawImage(video, Math.floor(video.videoWidth * x), Math.floor(video.videoHeight * y), 1, 1, 0, 0, 1, 1);
        const rgb = ctx.getImageData(0, 0, 1, 1).data;
        if (rgb[index] > 180 && rgb[(index + 1) % 3] < 80 && rgb[(index + 2) % 3] < 80) matches++;
      }
    }
    return matches >= 5;
  }, channel, { timeout: 25000, polling: 25 });
  await waitForColor(0);
  if (monitor) {
    // Runner-clock observation includes automation, capture, WebRTC and polling.
    const samples = [];
    for (let i = 0; i < 12; i++) {
      const channel = (i + 1) % 2;
      const start = performance.now();
      await fixture.evaluate(index => {
        document.body.style.background = index ? '#00ff00' : '#ff0000';
      }, channel);
      await waitForColor(channel);
      samples.push(Math.round(performance.now() - start));
    }
    samples.sort((a, b) => a - b);
    console.log('Monitor change-to-receiver samples (ms):', JSON.stringify(samples));
    // A separate native window covers the browser. A tab or window capture
    // would keep showing the red page and fail the receiver pixel assertion.
    appWindow = spawn('/usr/bin/python3', ['-c', [
      'import tkinter as tk',
      'window = tk.Tk()',
      'window.title("SecondLife native fixture")',
      'window.geometry(f"{window.winfo_screenwidth()}x{window.winfo_screenheight()}+0+0")',
      'window.configure(bg="#00ff00")',
      'window.update()',
      'window.lift()',
      'print("Native window mapped:", window.winfo_viewable(), window.winfo_geometry(), flush=True)',
      'from PIL import ImageGrab',
      'def check_desktop():',
      '    shot = ImageGrab.grab()',
      '    print("Desktop colors:", [shot.getpixel((shot.width*i//4, shot.height*i//4)) for i in (1,2,3)], flush=True)',
      'window.after(1500, check_desktop)',
      'window.mainloop()',
    ].join('\n')], { stdio: 'inherit' });
  } else {
    await fixture.evaluate(() => { document.body.style.background = 'rgb(0,255,0)'; });
  }
  await waitForColor(1).catch(async error => {
    console.log('Host capture', await host.locator('video').evaluate(v => ({
      time: v.currentTime, dimensions: [v.videoWidth, v.videoHeight], track: v.srcObject?.getVideoTracks()[0]?.getSettings(),
    })));
    console.log('Receiver video', await receiver.locator('video').evaluate(v => {
      const ctx = document.createElement('canvas').getContext('2d');
      if (v.videoWidth) ctx.drawImage(v, v.videoWidth >> 1, v.videoHeight >> 1, 1, 1, 0, 0, 1, 1);
      return { time: v.currentTime, visibility: document.visibilityState, rgb: [...ctx.getImageData(0, 0, 1, 1).data] };
    }));
    throw error;
  });
  assert.equal(await host.locator('video').evaluate(el => el.srcObject.getVideoTracks()[0].getSettings().displaySurface), monitor ? 'monitor' : 'browser');
  await host.locator('#source-label').getByText(monitor ? /entire display/ : /one browser tab/).waitFor();
  appWindow?.kill();
  await host.bringToFront();
  await host.locator('#stop').click();
  await receiver.locator('#join-card').waitFor();
  console.log(monitor ? 'Receiver followed a switch from a browser to a separate native app on the shared monitor.' : 'Received two verified colors from a browser tab using native getDisplayMedia.');
} finally {
  appWindow?.kill();
  await receiverBrowser?.close();
  await browser?.close();
  await new Promise(resolve => app.close(resolve));
}
