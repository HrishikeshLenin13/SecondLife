import assert from 'node:assert/strict';

export async function checkDashboard(host, device, { interrupt = false } = {}) {
  if (interrupt) {
    // Fake the platform voice list and audio sink. Pairing and all data use the real server.
    await device.addInitScript(() => {
      window.testSpeech = [];
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
      const engine = new EventTarget();
      engine.getVoices = () => window.testVoices || [{ localService: false, lang: 'en-US' }];
      engine.speak = utterance => {
        window.testSpeech.push([utterance.text, utterance.voice.localService]);
        setTimeout(() => utterance.onend(), 0);
      };
      engine.cancel = () => {};
      Object.defineProperty(window, 'speechSynthesis', { value: engine });
    });
  }
  await host.locator('#capability').selectOption('dashboard');
  await host.locator('#create').click();
  await host.locator('#invite-panel').waitFor();
  await device.goto(await host.locator('#invite').inputValue());
  await device.locator('#join').click();
  await host.locator('#approval').waitFor();
  assert.equal(await host.locator('#code').textContent(), await device.locator('#viewer-code').textContent());
  await host.locator('#approve').click();
  await host.locator('#task-title').fill('Build phone app');
  await host.getByRole('button', { name: 'Post update' }).click();
  await device.locator('#task-cards').getByText('Build phone app').waitFor();
  await device.getByText('1 task running', { exact: true }).waitFor();
  if (interrupt) {
    assert.ok(await device.locator('#read-briefing').isDisabled(), 'Remote-only voices must be excluded');
    await device.evaluate(() => {
      window.testVoices = [{ localService: false, lang: 'en-US' }, { localService: true, lang: 'en-US' }];
      speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    });
    assert.deepEqual(await device.evaluate(() => window.testSpeech), []);
    await device.getByRole('button', { name: 'Spoken updates' }).click();
  }
  await host.getByText('Ask your device', { exact: true }).click();
  const form = host.locator('#question-form');
  await form.getByLabel('Question', { exact: true }).fill('Which report should I prepare?');
  await form.getByLabel('First choice').fill('Summary');
  await form.getByLabel('Second choice').fill('Full report');
  await form.getByRole('button', { name: 'Send question' }).click();
  const choice = device.getByRole('button', { name: 'Full report' });
  await choice.waitFor();
  await device.getByText('1 question needs your answer', { exact: true }).waitFor();
  assert.match(await device.title(), /^\(1\)/);
  if (interrupt) {
    await device.waitForFunction(() => window.testSpeech.some(([text]) => text.includes('Which report should I prepare?')));
    await device.getByRole('button', { name: 'Read briefing' }).click();
    await device.waitForFunction(() => window.testSpeech.some(([text]) => text.includes('1 question awaiting your answer.')));
  }
  await choice.focus();
  await host.locator('#task-state').selectOption('done');
  await host.getByRole('button', { name: 'Post update' }).click();
  await device.locator('#task-cards').getByText('done', { exact: true }).waitFor();
  assert.equal(await device.locator('#task-cards li').count(), 1);
  if (interrupt) await device.waitForFunction(() => window.testSpeech.some(([text]) => text === 'Build phone app is complete.'));
  assert.ok(await choice.evaluate(el => el === document.activeElement), 'Polling must preserve keyboard focus on the phone');
  if (interrupt) {
    let count = 0;
    const route = '**/status?*';
    const outage = async r => { count++; await r.abort('failed'); };
    await device.route(route, outage);
    await device.locator('#receiver-status').filter({ hasText: 'Connection interrupted.' }).waitFor();
    assert.ok(await choice.isDisabled());
    assert.ok(await device.locator('#read-briefing').isDisabled());
    await host.locator('#task-title').fill('New task while offline');
    await host.getByRole('button', { name: 'Post update' }).click();
    await new Promise((resolve, reject) => {
      const started = Date.now();
      function check() {
        if (count >= 3) return resolve();
        if (Date.now() - started > 25000) return reject(new Error('Three interrupted status requests were expected'));
        setTimeout(check, 120);
      }
      check();
    });
    await device.unroute(route, outage);
    await device.getByText('Task dashboard reconnected.', { exact: true }).waitFor();
    await device.locator('#task-cards').getByText('New task while offline').waitFor();
  }
  await choice.click();
  for (const page of [host, device]) {
    await page.locator('#device-questions').getByText('Answer · Full report', { exact: true }).waitFor();
  }
  assert.doesNotMatch(await device.title(), /^\(1\)/);
  if (interrupt) {
    const speech = await device.evaluate(() => window.testSpeech);
    assert.ok(speech.every(([, local]) => local));
    assert.equal(speech.filter(([text]) => text.startsWith('1 new question.')).length, 1);
  }
  await host.getByText('Test a web app on this device', { exact: true }).click();
  const check = host.locator('#check-form');
  await check.getByLabel('App URL', { exact: false }).fill('https://example.org/demo');
  await check.getByLabel('What should the tester verify?').fill('Can you find Save?');
  await check.getByRole('button').click();
  const row = device.locator('#device-questions li').filter({ hasText: 'Can you find Save?' });
  assert.equal(await row.getByRole('link').getAttribute('href'), 'https://example.org/demo');
  await device.context().route('https://example.org/demo', r => r.fulfill({ contentType: 'text/html', body: '<button>Save</button>' }));
  const [target] = await Promise.all([device.waitForEvent('popup'), row.getByRole('link').click()]);
  await target.getByRole('button', { name: 'Save' }).click();
  await target.close();
  await row.locator('textarea').fill('Save is clipped in landscape.');
  await row.getByRole('button', { name: 'Fail', exact: true }).click();
  await host.getByText('Save is clipped in landscape.', { exact: true }).waitFor();
  const [download] = await Promise.all([host.waitForEvent('download'), host.getByRole('button', { name: 'Download test report' }).click()]);
  const stream = await download.createReadStream();
  const parts = [];
  for await (const part of stream) parts.push(part);
  const report = JSON.parse(Buffer.concat(parts).toString());
  assert.equal(report.result, 'Fail');
  assert.equal(report.note, 'Save is clipped in landscape.');
  assert.equal(report.receiverViewport.width, await device.evaluate(() => innerWidth));
  await device.locator('#disconnect').click();
  await host.locator('#create:enabled').waitFor();
  assert.equal(await host.locator('#device-questions li').count(), 0);
}
