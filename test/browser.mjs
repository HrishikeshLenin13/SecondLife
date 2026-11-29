// Optional browser integration test. The source is a synthetic animated canvas,
// not a real screen or private content. This exercises an actual WebRTC stream.
import { checkDeskBoard } from './desk-flow.mjs';
import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';
import { createApp, localAddresses } from '../src/index.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const testLan = process.env.SECONDLIFE_TEST_LAN === '1';
const addresses = testLan ? localAddresses() : ['192.0.2.1'];
if (testLan) assert.ok(addresses.length, 'The LAN test requires a non-loopback IPv4 address');
const nativeDisplay = { state: 'starting' };
const server = createApp({ addresses, nativeDisplay });
await new Promise((resolve) => server.listen(0, testLan ? '0.0.0.0' : '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({
  headless: true,
  channel: 'chromium',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});

try {
  const host = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const viewer = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 844 } });
  await viewer.addInitScript(() => {
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: {
      async request() {
        const lock = new EventTarget();
        lock.release = async () => { window.fixtureWakeHeld = false; lock.dispatchEvent(new Event('release')); };
        window.fixtureWakeHeld = true;
        return lock;
      },
    } });
  });
  const pageErrors = [];
  for (const page of [host, viewer]) page.on('pageerror', (error) => pageErrors.push(error.message));
  await host.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
      value: async options => {
        if (options.audio && window.failNextAudioCapture) {
          window.failNextAudioCapture = false;
          throw new DOMException('No available tab', 'NotFoundError');
        }
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 360;
        const ctx = canvas.getContext('2d');
        let frame = 0;
        setInterval(() => {
          ctx.fillStyle = frame++ % 2 ? '#9452dd' : '#18a472';
          ctx.fillRect(0, 0, 640, 360);
          ctx.fillStyle = '#ffffff'; ctx.font = '32px sans-serif';
          ctx.fillText('SecondLife synthetic test stream', 35, 180);
        }, 100);
        const result = canvas.captureStream(10);
        if (options.audio) {
          const audio = new AudioContext();
          const oscillator = audio.createOscillator();
          const target = audio.createMediaStreamDestination();
          oscillator.connect(target);
          oscillator.start();
          await audio.resume();
          result.addTrack(target.stream.getAudioTracks()[0]);
        }
        return result;
      },
    });
  });
  await host.goto(base + '/host');
  await host.locator('#create:enabled').waitFor();
  assert.equal(await host.locator('#capability option[value=display-compat]').isDisabled(), true);
  assert.equal(await host.locator('#capability option[value=camera]').isDisabled(), true);
  assert.equal(await host.locator('#capability').inputValue(), 'display');
  await host.getByText('Starting the virtual monitor.', { exact: false }).waitFor();
  nativeDisplay.state = 'unavailable';
  await host.getByText('Virtual monitor unavailable.', { exact: false }).waitFor();
  if (!testLan) await host.locator('#address').selectOption(base);
  await host.getByRole('button', { name: 'Create one-time invitation' }).click();
  const invitation = host.locator('#invite');
  await invitation.waitFor({ state: 'visible' });
  assert.equal(await host.locator('#open-test').isVisible(), !testLan);
  await viewer.goto(await invitation.inputValue());
  if (testLan) {
    assert.equal(new URL(viewer.url()).hostname, addresses[0]);
    assert.equal(await viewer.evaluate(() => window.isSecureContext), false);
  }
  await viewer.getByRole('button', { name: 'Request connection' }).click();
  await viewer.locator('#viewer-code').waitFor({ state: 'visible' });
  await host.locator('#approval').waitFor({ state: 'visible' });
  assert.equal(await viewer.locator('#viewer-code').textContent(), await host.locator('#code').textContent());
  await host.getByRole('button', { name: 'Approve', exact: true }).click();
  await host.getByRole('button', { name: 'Share entire screen' }).click();
  await viewer.waitForFunction(() => {
    const v = document.querySelector('video');
    return v.videoWidth === 640 && v.videoHeight === 360 && v.currentTime > 0;
  }, undefined, { timeout: 20_000 });
  assert.equal(await viewer.locator('#video').isVisible(), true);
  await host.locator('#display-quality').selectOption('economy');
  await host.getByText('Capture quality updated.').waitFor();
  const refreshedOffer = host.waitForRequest(req => req.url().endsWith('/signal') && req.postDataJSON()?.type === 'offer');
  await viewer.locator('video').evaluate(v => v.pause());
  await viewer.locator('#refresh-video').click();
  await refreshedOffer;
  await viewer.waitForFunction(() => {
    const v = document.querySelector('video');
    return !v.paused && v.videoWidth === 640 && v.currentTime > 0.3;
  });
  assert.equal(await host.locator('#stop').isVisible(), true);
  for (const page of [host, viewer]) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Controls fit the viewport');
  }
  await viewer.bringToFront();
  await viewer.locator('#fullscreen').click();
  await viewer.waitForFunction(() => document.fullscreenElement?.classList.contains('receiver-preview'));
  await viewer.evaluate(() => document.exitFullscreen());
  await host.getByRole('button', { name: 'Stop sharing' }).click();
  await viewer.locator('#join-card').waitFor({ state: 'visible' });
  assert.equal(await host.locator('#video').isVisible(), false);

  await host.locator('#address').selectOption(base);
  assert.equal(await host.locator('#capability option[value=display-compat]').isDisabled(), false);
  assert.equal(await host.locator('#capability option[value=camera]').isDisabled(), false);
  // A second pairing exercises decline and re-pairing.
  await host.getByRole('button', { name: 'Create one-time invitation' }).click();
  await invitation.waitFor({ state: 'visible' });
  assert.equal(await host.locator('#open-test').isVisible(), true);
  await viewer.goto(await invitation.inputValue());
  await viewer.getByRole('button', { name: 'Request connection' }).click();
  await host.locator('#approval').waitFor({ state: 'visible' });
  await host.getByRole('button', { name: 'Decline' }).click();
  await viewer.getByText('The host declined this connection.').waitFor({ state: 'visible' });
  await viewer.context().grantPermissions(['camera', 'microphone'], { origin: base });
  for (const capability of ['camera', 'microphone']) {
    console.log('Checking ' + capability);
    await host.locator('#capability').selectOption(capability);
    await host.locator('#create').click();
    await invitation.waitFor({ state: 'visible' });
    await viewer.goto(await invitation.inputValue());
    await viewer.locator('#join').click();
    await host.locator('#approve').click();
    await viewer.locator('#capture').click();
    await host.waitForFunction(kind => {
      const player = document.querySelector('video');
      return player.currentTime > 0 && player.srcObject?.getTracks().some(track => track.kind === kind && track.readyState === 'live');
    }, capability === 'camera' ? 'video' : 'audio', { timeout: 20_000 }).catch(async error => {
      for (const page of [host, viewer]) console.log(await page.evaluate(() => {
        const player = document.querySelector('video');
        return { status: [...document.querySelectorAll('[role=status]')].map(el => el.textContent),
          time: player.currentTime, ready: player.readyState, paused: player.paused,
          tracks: player.srcObject?.getTracks().map(t => [t.kind, t.readyState, t.muted]) };
      }));
      throw error;
    });
    if (capability === 'camera') {
      await host.locator('#studio').click();
      assert.ok(await host.locator('body').evaluate(el => el.classList.contains('studio')));
      await host.keyboard.press('Escape');
      assert.equal(await host.locator('body').evaluate(el => el.classList.contains('studio')), false);
    }
    await viewer.locator('#disconnect').click();
    await host.locator('#create:enabled').waitFor();
  }
  await host.locator('#capability').selectOption('controls');
  await host.locator('#create').click();
  await invitation.waitFor({ state: 'visible' });
  await viewer.goto(await invitation.inputValue());
  await viewer.locator('#join').click();
  await host.locator('#approve').click();
  await host.evaluate(() => {
    const port = { id: 'test', name: 'Test MIDI output', send: bytes => window.midiOutput.push(bytes) };
    window.midiOutput = [];
    const access = new EventTarget();
    access.outputs = new Map([[port.id, port]]);
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => access });
  });
  await host.locator('#enable-midi').click();
  await host.locator('#midi-port').selectOption('test');
  await host.locator('#midi-host').waitFor({ state: 'visible' });
  await viewer.getByRole('button', { name: 'Pad 1', exact: true }).click();
  await host.getByText('128 · 36 · 0').waitFor();
  assert.deepEqual(await host.evaluate(() => window.midiOutput.slice(-2)), [[144,36,100],[128,36,0]]);
  await viewer.evaluate(() => {
    const sensor = class extends Event {};
    Object.defineProperty(window, 'DeviceOrientationEvent', { configurable: true, value: sensor });
  });
  await viewer.locator('#enable-tilt').click();
  await viewer.evaluate(() => window.dispatchEvent(Object.assign(new Event('deviceorientation'), { gamma: 90 })));
  await host.getByText('176 · 16 · 127').waitFor();
  await viewer.locator('#disconnect').click();
  await host.locator('#create:enabled').waitFor();
  await host.locator('#capability').selectOption('files');
  await host.locator('#create').click();
  await invitation.waitFor({ state: 'visible' });
  await viewer.goto(await invitation.inputValue());
  await viewer.locator('#join').click();
  await host.locator('#approve').click();
  await host.locator('#file-shelf').waitFor({ state: 'visible' });
  await viewer.locator('[data-file=input]').setInputFiles({ name: 'decline.txt', mimeType: 'text/plain', buffer: Buffer.from('declined') });
  await viewer.locator('[data-file=offer]').click();
  await host.locator('[data-file=decline]').click();
  await viewer.getByText('Offer declined. Choose another file.').waitFor();
  assert.equal(await host.locator('[data-file=save]').isVisible(), false);

  const payload = Buffer.alloc(91_234, 0x5a);
  await host.locator('[data-file=input]').setInputFiles({ name: 'sample.bin', mimeType: 'application/octet-stream', buffer: payload });
  await host.locator('[data-file=offer]').click();
  await viewer.locator('[data-file=accept]').click();
  await viewer.locator('[data-file=save]').waitFor();
  const downloadEvent = viewer.waitForEvent('download');
  await viewer.locator('[data-file=save]').click();
  const download = await downloadEvent;
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  assert.deepEqual(Buffer.concat(chunks), payload);
  assert.equal(download.suggestedFilename(), 'sample.bin');
  await viewer.locator('#disconnect').click();
  await host.locator('#create:enabled').waitFor();
  await host.locator('#capability').selectOption('speakers');
  await host.locator('#create').click();
  await invitation.waitFor({ state: 'visible' });
  await viewer.goto(await invitation.inputValue());
  await viewer.locator('#join').click();
  await host.locator('#approve').click();
  await viewer.getByText('This session plays sound only.', { exact: false }).waitFor();
  await viewer.bringToFront();
  await viewer.locator('#wake').click();
  await viewer.waitForFunction(() => window.fixtureWakeHeld);
  await viewer.locator('#wake').click();
  await viewer.waitForFunction(() => window.fixtureWakeHeld === false);

  await host.evaluate(() => { window.failNextAudioCapture = true; });
  await host.locator('#share').click();
  await host.getByText('No tab audio source was available.', { exact: false }).waitFor();
  await host.locator('#share').click();
  await viewer.waitForFunction(() => {
    const player = document.querySelector('video');
    const tracks = player.srcObject?.getTracks();
    return player.currentTime > 0 && tracks?.length === 1 && tracks[0].kind === 'audio';
  });
  await host.locator('#stop').click();
  await viewer.locator('#join-card').waitFor();
  if (testLan) await host.locator('#address').selectOption('http://' + addresses[0] + ':' + server.address().port);
  await host.locator('#capability').selectOption('dashboard');
  await host.locator('#create').click();
  await host.locator('#invite-panel').waitFor();
  await viewer.goto(await host.locator('#invite').inputValue());
  await viewer.locator('#join').click();
  await host.locator('#approve').click();
  await host.locator('#task-title').fill('Build phone app');
  await host.getByRole('button', { name: 'Post update' }).click();
  await viewer.locator('#task-cards').getByText('Build phone app').waitFor();
  await host.locator('#task-state').selectOption('done');
  await host.getByRole('button', { name: 'Post update' }).click();
  await viewer.locator('#task-cards').getByText('done', { exact: true }).waitFor();
  assert.equal(await viewer.locator('#task-cards li').count(), 1);
  await viewer.locator('#disconnect').click();
  await host.locator('#create:enabled').waitFor();
  await checkDeskBoard(host, viewer, { touch: true });
  assert.deepEqual(pageErrors, []);
  console.log('Browser integration passed for display, camera, microphone, speakers, MIDI and files.');
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
