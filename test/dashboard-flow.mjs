import assert from 'node:assert/strict';

export async function checkDashboard(host, device, { interrupt = false } = {}) {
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
  await host.locator('#dashboard summary').click();
  const form = host.locator('#question-form');
  await form.getByLabel('Question', { exact: true }).fill('Which report should I prepare?');
  await form.getByLabel('First choice').fill('Summary');
  await form.getByLabel('Second choice').fill('Full report');
  await form.getByRole('button', { name: 'Send question' }).click();
  const choice = device.getByRole('button', { name: 'Full report' });
  await choice.waitFor();
  await choice.focus();
  await host.locator('#task-state').selectOption('done');
  await host.getByRole('button', { name: 'Post update' }).click();
  await device.locator('#task-cards').getByText('done', { exact: true }).waitFor();
  assert.equal(await device.locator('#task-cards li').count(), 1);
  assert.ok(await choice.evaluate(el => el === document.activeElement), 'Polling must preserve keyboard focus on the phone');
  if (interrupt) {
    let count = 0;
    const route = '**/status?*';
    const outage = async r => { count++; await r.abort('failed'); };
    await device.route(route, outage);
    await device.getByText('Connection interrupted.', { exact: false }).waitFor();
    assert.ok(await choice.isDisabled());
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
  await device.locator('#disconnect').click();
  await host.locator('#create:enabled').waitFor();
  assert.equal(await host.locator('#device-questions li').count(), 0);
}
