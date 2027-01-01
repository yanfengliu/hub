import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { chromium, expect } from '@playwright/test';
import { start } from '../src/http.mjs';
import { Library } from '../src/store.mjs';

const desktop = { width: 1280, height: 900 };
const phone = { width: 390, height: 844 };
const base = { actor: 'Lighting artist', stream: 'lighting', status: 'review', summary: 'The lamps come on at dusk.' };
const pair = {
  ...base, key: 'dusk-1', title: 'The harbor beacon', revision: '123abc4', question: 'Keep the warm sky?',
  study: {
    before: 'day.png', after: 'dusk.png', camera: 'Pier', frame: 16, seed: 42, beforeRevision: 'def4321',
    beforeNote: 'At noon the white tower disappears against the sky. Compare it with the headland. '.repeat(9).trim(),
  },
};
const later = {
  ...base, key: 'dusk-2', title: 'Raise the lamps', revision: '345abc6', study: { after: 'dusk.png' },
};
const comment = 'Keep the shape of this cloud.';
const reply = 'Kept the silhouette.';

async function view(browser, viewport, run) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => {
      if (response.status() >= 400) errors.push(response.status() + ' ' + new URL(response.url()).pathname);
    });
    page.setDefaultTimeout(15_000);
    const result = await run(page);
    assert.deepEqual(errors, []);
    return result;
  } finally {
    await context.close();
  }
}

async function prepare(browser, cwd, home) {
  // Render original, matched fixtures in a blank tab before opening the desk.
  const [day, dusk] = await view(browser, desktop, page => page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const pen = canvas.getContext('2d');
    return ['#7ac9ed', '#f29054'].map((sky, i) => {
      pen.fillStyle = sky;
      pen.fillRect(0, 0, 640, 360);
      pen.fillStyle = i ? '#fbd6be' : '#fbfdfd';
      pen.beginPath();
      pen.ellipse(460, 72, 65, 19, 0, 0, Math.PI * 2);
      pen.fill();
      pen.fillStyle = i ? '#142f49' : '#24677c';
      pen.fillRect(0, 235, 640, 125);
      pen.fillStyle = '#faf2de';
      pen.fillRect(165, 110, 38, 130);
      pen.fillStyle = '#793d30';
      pen.fillRect(157, 96, 54, 18);
      pen.fillStyle = i ? '#ffed99' : '#346179';
      pen.fillRect(174, 126, 20, 20);
      return canvas.toDataURL('image/png').split(',')[1];
    });
  }));
  const library = new Library(home);
  try {
    for (const [id, name] of [['coast', 'Coast'], ['ridge', 'Ridge']]) {
      const root = join(cwd, id);
      mkdirSync(root);
      writeFileSync(join(root, 'day.png'), Buffer.from(day, 'base64'));
      library.register({ id, name, root });
    }
    writeFileSync(join(cwd, 'coast', 'dusk.png'), Buffer.from(dusk, 'base64'));
    library.submit('ridge', { ...base, title: 'Hill path', key: 'hills', study: { after: 'day.png' } });
    library.submit('coast', { ...base, stream: 'water', title: 'Shoreline', key: 'waves', study: { after: 'day.png' } });
  } finally {
    library.close();
  }
}

async function fits(page, width) {
  const sizes = await page.evaluate(() => ({
    viewport: innerWidth, page: document.documentElement.scrollWidth,
    clipped: [...document.querySelectorAll('#controls button, #controls a, #position')].filter(node => {
      const rect = node.getBoundingClientRect();
      return rect.left < 0 || rect.right > innerWidth;
    }).map(node => node.id),
  }));
  assert.equal(sizes.viewport, width);
  assert.ok(sizes.page <= width, 'Horizontal overflow at ' + width + 'px');
  assert.deepEqual(sizes.clipped, []);
}

async function side(page, expected) {
  const image = page.locator('#surface img:visible');
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute('data-side', expected);
  await image.evaluate(el => el.decode());
  await expect(page.locator('#copy')).toHaveText(expected === 'before' ? pair.study.beforeNote : pair.summary);
  await expect(page.locator('#which')).toHaveText(expected === 'before' ? 'Before' : 'After');
  await expect(page.locator('#mediaError')).toBeHidden();
}

async function compare(page) {
  await expect(page.locator('#position')).toHaveText('1 / 3');
  await expect(page.locator('#newest')).toHaveText('Newest first');
  await expect(page.locator('#prev')).toBeDisabled();
  await expect(page.locator('#strip button').first().locator('.latest')).toHaveText('Newest');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#position')).toHaveText('1 / 3');
  await expect(page.locator('#strip button')).toHaveCount(3);
  await expect(page.locator('#strip').getByRole('button', { name: pair.title })).toHaveCount(1);
  await side(page, 'after');
  await fits(page, desktop.width);
  const geometry = () => page.evaluate(() => [
    '#screen', '#surface img:not([hidden])', '#controls', '#compare', '#prev', '#position', '#next',
    '#pin', '#original', '#expand', '#strip', '#strip button[aria-current=true]',
  ].map(selector => {
    const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
    return { selector, x, y, width, height };
  }));
  const button = await page.locator('#compare').boundingBox();
  await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2);
  const original = await geometry();
  const screen = await page.locator('#screen').boundingBox();
  // Sample the sky well away from the label or pointer. Keep all captures in memory.
  const clip = { x: Math.floor(screen.x + screen.width / 2), y: Math.floor(screen.y + screen.height / 3), width: 24, height: 24 };
  const samples = { after: await page.screenshot({ clip }) };
  for (let cycle = 0; cycle < 8; cycle++) {
    for (const expected of ['before', 'after']) {
      await page.mouse.down();
      await page.mouse.up();
      await side(page, expected);
      assert.deepEqual(await geometry(), original, 'Viewer moved during comparison ' + (cycle + 1));
      const pixels = await page.screenshot({ clip });
      samples[expected] ??= pixels;
      assert.ok(samples[expected].equals(pixels), 'Frame changed between visits');
    }
  }
  assert.ok(!samples.after.equals(samples.before), 'Compare did not change the visible picture');
}

async function keysAndLink(page) {
  const active = page.locator('#strip button[aria-current=true]');
  await active.click();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#title')).toHaveText('Shoreline');
  await expect(page.locator('#newest')).toContainText('Jump to newest');
  await expect(active).toBeFocused();
  await expect(page.locator('#compare')).toBeDisabled();
  await page.keyboard.press('ArrowLeft');
  await expect(active).toHaveAccessibleName(pair.title);
  await expect(active).toBeFocused();
  await page.keyboard.press('f');
  await expect(page.getByRole('button', { name: 'Return to review' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Expand viewer' })).toBeVisible();
  await page.keyboard.press('b');
  await side(page, 'before');
  const link = new URL(page.url());
  assert.equal(link.hash, '#review/coast/dusk-1');
  assert.equal(link.searchParams.get('side'), 'before');
  await page.reload();
  await expect(page.locator('#title')).toHaveText(pair.title);
  await side(page, 'before');
  await fits(page, desktop.width);
}

async function pinAndReply(page, call, entryId) {
  const pin = page.getByRole('button', { name: 'Pin feedback on frame' });
  const note = page.getByRole('textbox', { name: 'Leave feedback' });
  await pin.click();
  const box = await page.locator('#surface').boundingBox();
  const height = box.width * 360 / 640;
  const pad = (box.height - height) / 2;
  assert.ok(pad > 8, 'Fixture must have a visible letterbox');
  await page.mouse.click(box.x + box.width / 2, box.y + pad / 2);
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#screen .draft')).toHaveCount(0);
  const x = 460 / 640, y = 72 / 360;
  await page.mouse.click(box.x + box.width * x, box.y + pad + height * y);
  await expect(note).toBeFocused();
  await expect(page.locator('#screen .draft')).toHaveCount(1);
  await note.fill(comment);
  await note.press('ArrowLeft');
  await side(page, 'before');
  await call('submit_progress', later);
  // Wait for the live desk refresh, without forcing navigation or reloading.
  await expect(page.locator('#position')).toHaveText('2 / 4', { timeout: 15_000 });
  await expect(page.locator('#newest')).toBeEnabled();
  await expect(page.locator('#strip .latest')).toHaveCount(1);
  await expect(page.locator('#title')).toHaveText(pair.title);
  await side(page, 'before');
  await expect(note).toHaveValue(comment);
  await expect(note).toBeFocused();
  await page.locator('#compare').click();
  await side(page, 'after');
  await expect(note).toHaveValue('');
  await expect(page.locator('#screen .pin')).toHaveCount(0);
  await page.locator('#compare').click();
  await expect(note).toHaveValue(comment);
  await expect(page.locator('#screen .draft')).toHaveCount(1);
  await note.press('Control+Enter');
  await expect(page.locator('#notes')).toContainText(comment);
  await expect(note).toHaveValue('');
  await expect(page.locator('#screen .pin:not(.draft)')).toHaveCount(1);
  const { items } = await call('list_feedback', { state: 'open' });
  assert.equal(items.length, 1);
  const [saved] = items;
  assert.equal(saved.body, comment);
  assert.equal(saved.entryId, entryId);
  assert.equal(saved.side, 'before');
  assert.equal(saved.revision, pair.revision);
  assert.equal(saved.beforeRevision, pair.study.beforeRevision);
  assert.equal(saved.frame, pair.study.frame);
  assert.ok(Math.abs(saved.x - x) * box.width < 2, 'Horizontal pin offset');
  assert.ok(Math.abs(saved.y - y) * height < 2, 'Vertical pin offset');

  await call('acknowledge_feedback', { id: saved.id, note: reply });
  await expect(page.locator('#notes .reply')).toHaveText(reply, { timeout: 15_000 });
  await page.locator('#strip').getByRole('button', { name: 'Shoreline' }).click();
  await expect(page.locator('#title')).toHaveText('Shoreline');
  await page.locator('#strip').getByRole('button', { name: pair.title }).click();
  await side(page, 'after');
  await page.getByRole('button', { name: 'Newer study' }).click();
  await expect(page.locator('#title')).toHaveText(later.title);
  await expect(page.locator('#notes .comment, #screen .pin')).toHaveCount(0);
  await expect(note).toHaveValue('');
  await page.getByRole('link', { name: /^Feedback/ }).click();
  await expect(page.locator('#list article')).toHaveCount(1);
  await expect(page.locator('#list .reply')).toHaveText(reply);
  await expect(page.locator('#list .poster img')).toHaveAttribute('data-src', /\/before\//);
  await expect(page.locator('#list .excerpt small')).toContainText(pair.study.beforeRevision);
  await page.locator('#list .title').click();
  await side(page, 'before');
  const link = new URL(page.url());
  assert.equal(link.searchParams.get('pin'), String(saved.id));
  await page.reload();
  await expect(page.locator('#notes .comment')).toBeFocused();
  await note.fill('Keep editing while a reply arrives.');
  await call('acknowledge_feedback', { id: saved.id, note: 'Recorded again.' });
  await expect(page.locator('#notes .reply')).toHaveText('Recorded again.', { timeout: 15_000 });
  await expect(note).toBeFocused();
  await expect(note).toHaveValue('Keep editing while a reply arrives.');
  await note.fill('');
  await page.locator('#expand').click();
  await page.locator('#screen .pin').click();
  await expect(page.locator('body')).not.toHaveClass(/wide/);
  await expect(page.locator('#notes .comment')).toBeFocused();
  await side(page, 'before');
  await page.getByRole('button', { name: 'Resolve', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible();
  const { items: resolved } = await call('list_feedback', { state: 'resolved' });
  assert.deepEqual(resolved.map(row => row.id), [saved.id]);
  return link.href;
}

async function filters(page) {
  await page.getByRole('button', { name: 'Ridge', exact: true }).click();
  await expect(page.locator('#title')).toHaveText('Hill path');
  await expect(page.locator('#position')).toHaveText('1 / 1');
  await expect(page.locator('#order')).toBeHidden();
  await expect(page.locator('#notes .comment')).toHaveCount(0);
  await page.getByRole('button', { name: 'All projects', exact: true }).click();
  await page.keyboard.press('/');
  const search = page.getByRole('searchbox');
  await expect(search).toBeFocused();
  await search.fill('beacon');
  await expect(page.locator('#title')).toHaveText(pair.title);
  await expect(page.locator('#position')).toHaveText('1 / 1');
  await page.locator('#compare').click();
  await side(page, 'before');
  await page.getByRole('link', { name: 'Activity' }).click();
  await expect(search).toHaveValue('');
  await page.getByRole('link', { name: 'Review' }).click();
  await expect(search).toHaveValue('beacon');
  await side(page, 'before');
  await page.getByRole('button', { name: 'Ridge', exact: true }).click();
  await expect(search).toHaveValue('');
  await page.getByRole('button', { name: 'All projects', exact: true }).click();
  await expect(search).toHaveValue('beacon');
  await side(page, 'before');
  await search.fill('');
  await search.press('Escape');
  await expect(search).not.toBeFocused();
  await page.getByRole('link', { name: 'Activity' }).click();
  const rows = page.locator('#list article');
  await expect(rows).toHaveCount(3);
  await page.getByRole('combobox', { name: 'Filter activity' }).selectOption('history');
  await expect(rows).toHaveCount(4);
  await page.getByRole('button', { name: 'Coast', exact: true }).click();
  await expect(rows).toHaveCount(3);
  await fits(page, desktop.width);
}

async function mobile(page, link) {
  await page.goto(link);
  await side(page, 'before');
  await expect(page.locator('#screen .pin')).toHaveCount(1);
  await fits(page, phone.width);
  // A long earlier caption makes the page taller. Keep the control visible
  // near the top while the rest of the long page is scrolled out of view.
  const compare = page.locator('#compare');
  await compare.evaluate(control => window.scrollTo(0, control.getBoundingClientRect().top + scrollY - 56));
  const button = await compare.boundingBox();
  assert.ok(button.y >= 0 && button.y <= 60);
  for (let i = 0; i < 6; i++) {
    await page.mouse.click(button.x + 18, button.y + 14);
    await side(page, i % 2 ? 'before' : 'after');
    assert.deepEqual(await compare.boundingBox(), button, 'Scrolled comparison moved');
  }
  await page.locator('#compare').click();
  await side(page, 'after');
  await expect(page.locator('#screen .pin')).toHaveCount(0);
  await fits(page, phone.width);
  await page.getByRole('link', { name: /^Feedback/ }).click();
  await page.getByRole('combobox', { name: 'Filter feedback' }).selectOption('resolved');
  await expect(page.locator('#list .reply')).toHaveText('Recorded again.');
  await fits(page, phone.width);
}

async function run(browser, cwd) {
  const home = join(cwd, 'library');
  await prepare(browser, cwd, home);
  const server = await start({ home, port: 0 });
  try {
    const client = new Client({ name: 'review-test', version: '1' });
    try {
      const entry = fileURLToPath(new URL('../bin/mcp.mjs', import.meta.url));
      await client.connect(new StdioClientTransport({
        command: process.execPath, args: [entry, '--project', 'coast'], cwd, env: { HUB_HOME: home },
      }));
      const call = async (name, args) => {
        const result = await client.callTool({ name, arguments: args });
        assert.ok(!result.isError, result.content[0]?.text);
        return result.structuredContent;
      };
      const { entryId } = await call('submit_progress', pair);
      const link = await view(browser, desktop, async page => {
        await page.goto(server.url);
        await compare(page);
        await keysAndLink(page);
        const pinned = await pinAndReply(page, call, entryId);
        await filters(page);
        return pinned;
      });
      await view(browser, phone, page => mobile(page, link));
      const writer = new Library(home);
      try {
        for (let i = 0; i < 50; i++) {
          const id = 'empty-' + i, root = join(cwd, id);
          mkdirSync(root);
          writer.onboard(root);
        }
        for (let i = 0; i < 99; i++) writer.submit('coast', { ...later, key: 'retain-' + i });
      } finally { writer.close(); }
      await call('submit_progress', { ...later, key: 'retain-latest' });
      for (const size of [desktop, phone]) await view(browser, size, async page => {
        await page.goto(server.url + '/?project=coast');
        const picker = page.getByRole('combobox', { name: 'Choose project' });
        await expect(page.locator('#projects button')).toHaveCount(3);
        await picker.selectOption('empty-49');
        await expect(page.locator('#empty')).toContainText('Waiting for a first update');
        await expect(page.locator('#projects button[aria-current=true]')).toHaveText('empty 49');
        await picker.selectOption('coast');
        await expect(page.locator('#strip button')).toHaveCount(100);
        await expect(page.locator('#position')).toHaveText('1 / 100');
        await page.locator('#strip button').last().click();
        await expect(page.locator('#next')).toBeDisabled();
        await page.locator('#newest').click();
        await expect(page.locator('#position')).toHaveText('1 / 100');
        await expect(page.locator('#strip .latest')).toBeInViewport();
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Home');
        await expect(page.locator('#position')).toHaveText('1 / 100');
        await fits(page, size.width);
        await page.goto(link);
        await expect(page.locator('#title')).toHaveText(pair.title);
        await expect(page.locator('#notes .reply')).toHaveText('Recorded again.');
        await expect(page.locator('#position')).toHaveText('1 / 1');
        await page.goto(server.url + '/?project=coast#review/coast/waves');
        await expect(page.locator('#copy')).toContainText('retired');
        await expect(page.locator('#compose')).toBeHidden();
      });
    } finally {
      await client.close();
    }
  } finally {
    await server.close();
  }
}

const cwd = mkdtempSync(join(tmpdir(), 'hub-browser-'));
try {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--hub-e2e=' + process.pid] });
  try {
    await run(browser, cwd);
  } finally {
    await browser.close();
  }
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
}
console.log('Passed comparison, keyboard, live MCP feedback and review at 1280×900 and 390×844.');
