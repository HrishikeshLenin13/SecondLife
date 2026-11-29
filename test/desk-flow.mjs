import assert from 'node:assert/strict';

export async function checkDeskBoard(host, device, { touch = false } = {}) {
  const board = page => page.locator('#desk-board');
  const canvas = page => board(page).locator('canvas');
  const ink = (page, x, y, expected) => page.waitForFunction(args => {
    const c = document.querySelector('#desk-board canvas');
    const pixel = c.getContext('2d').getImageData(args.x, args.y, 1, 1).data;
    return (pixel[0] < 160) === args.expected;
  }, { x, y, expected });
  async function from(page, x, y) {
    await canvas(page).scrollIntoViewIfNeeded();
    const rect = await canvas(page).boundingBox();
    return [rect.x + rect.width * x, rect.y + rect.height * y];
  }
  await host.locator('#capability').selectOption('desk');
  await host.locator('#create').click();
  await host.locator('#invite-panel').waitFor();
  await device.goto(await host.locator('#invite').inputValue());
  await device.locator('#join').click();
  await host.locator('#approval').waitFor();
  assert.equal(await host.locator('#code').textContent(), await device.locator('#viewer-code').textContent());
  await host.locator('#approve').click();
  await board(device).waitFor();
  await board(host).waitFor();
  const start = await from(device, 0.25, 0.5);
  const end = await from(device, 0.75, 0.5);
  await device.mouse.move(...start);
  await device.mouse.down();
  await device.mouse.move(...end, { steps: 6 });
  await ink(host, 600, 375, true); // Live preview before pen-up.
  await device.mouse.up();
  await host.locator('[data-desk=save]:enabled').waitFor();
  await host.mouse.click(...await from(host, 0.5, 0.25));
  await ink(device, 600, 188, true);
  await device.locator('[data-desk=undo]').click();
  await ink(host, 600, 375, false);
  await ink(host, 600, 188, true); // Undo affects only the author's strokes.

  if (touch) {
    await device.touchscreen.tap(...await from(device, 0.75, 0.25));
    await ink(host, 900, 188, true);
  }

  const text = '<example>\n  sample = 42';
  await device.locator('[data-desk=text]').fill(text);
  await device.locator('[data-desk=send]').click();
  await host.waitForFunction(value => document.querySelector('#desk-board pre')?.textContent === value, text);
  const url = 'https://example.org/notes';
  await host.locator('[data-desk=text]').fill(url);
  await host.locator('[data-desk=send]').click();
  const link = board(device).getByRole('link', { name: 'Open link' });
  await link.waitFor();
  assert.equal(await link.getAttribute('href'), url);

  if (touch) {
    const hostOrigin = new URL(host.url()).origin;
    await host.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: hostOrigin });
    await host.bringToFront();
    await board(host).locator('li').filter({ hasText: 'sample = 42' }).getByRole('button', { name: 'Copy' }).click();
    assert.equal(await host.evaluate(() => navigator.clipboard.readText()), text);
    if (await device.evaluate(() => !window.isSecureContext)) {
      await device.bringToFront();
      await board(device).locator('li').filter({ hasText: url }).getByRole('button', { name: 'Copy' }).click();
      assert.equal(await device.evaluate(() => getSelection().toString()), url);
    }
  }
  const downloading = host.waitForEvent('download');
  await host.locator('[data-desk=save]').click();
  const download = await downloading;
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  const png = Buffer.concat(chunks);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 750);
  assert.equal(download.suggestedFilename(), 'SecondLife-board.png');
  const containsTealInk = await host.evaluate(async encoded => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + encoded;
    await image.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 9;
    const ctx = c.getContext('2d');
    ctx.drawImage(image, 596, 184, 9, 9, 0, 0, 9, 9);
    const pixels = ctx.getImageData(0, 0, 9, 9).data;
    return pixels.some((r, i) => i % 4 === 0 && r === 25 && pixels[i + 1] === 78 && pixels[i + 2] === 82 && pixels[i + 3] === 255);
  }, png.toString('base64'));
  assert.ok(containsTealInk, 'Saved drawing contains the host’s teal stroke');
  assert.ok(await device.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await device.locator('#disconnect').click();
  await host.locator('#create:enabled').waitFor();
  assert.equal(await board(host).textContent(), '');
  assert.equal(await board(device).textContent(), '');
  console.log('Verified live ink before pen-up, both drawing directions, author undo, notes, links, PNG and session cleanup.');
}
