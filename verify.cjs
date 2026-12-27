'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const solutionsPath = process.argv[2];
const solutions = solutionsPath && JSON.parse(fs.readFileSync(solutionsPath, 'utf8'));
assert.equal(solutions?.length, 8, 'Pass the solutions JSON emitted by build-levels.kt.');
const demo = pathToFileURL(path.join(__dirname, 'index.html')).href;

const keyboardTurn = async (page, index, size, key) => {
  const tiles = page.locator('#board button');
  const current = await tiles.evaluateAll(list => list.indexOf(document.activeElement));
  assert.ok(current >= 0);
  const x = index % size - current % size;
  const y = Math.floor(index / size) - Math.floor(current / size);
  for (let step = 0; step < Math.abs(x); step++) await page.keyboard.press(x < 0 ? 'ArrowLeft' : 'ArrowRight');
  for (let step = 0; step < Math.abs(y); step++) await page.keyboard.press(y < 0 ? 'ArrowUp' : 'ArrowDown');
  await page.keyboard.press(key);
};
 
async function verify() {
  const browser = await chromium.launch({ channel: process.env.SIGNAL_CHROME_CHANNEL });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    const remote = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (/^https?:/.test(request.url())) remote.push(request.url()); });
    await page.clock.install();
    await page.goto(demo);
    const tiles = page.locator('#board .tile');
    assert.equal(await tiles.count(), 16);
    assert.equal(await page.locator('#board button[tabindex="0"]').count(), 0);

    if (process.env.SIGNAL_SCREENSHOT_DIR) {
      await page.screenshot({path: path.join(process.env.SIGNAL_SCREENSHOT_DIR, 'desktop.png')});
    }

    // Connect both terminals along a shortcut in pack 01 without powering the relay.
    await page.locator('#practice').click();
    for (const index of solutions[0][0]) await tiles.nth(index).click();
    await page.clock.runFor(760);
    for (const [index, turns] of [[6, 1], [11, 1], [12, 3], [7, 1], [8, 3], [13, 2], [14, 1]]) {
      for (let turn = 0; turn < turns; turn++) await tiles.nth(index).click();
    }
    assert.equal(await page.locator('#signal-label').textContent(), 'OUT linked');
    assert.equal(await page.locator('#output-ports .active.waiting').count(), 1);
    assert.match(await page.locator('#message').textContent(), /Output reached/);
    if (process.env.SIGNAL_SCREENSHOT_DIR) {
      await page.screenshot({path: path.join(process.env.SIGNAL_SCREENSHOT_DIR, 'out-linked.png'), animations: 'disabled'});
    }
    await page.locator('#end').click();

    for (const [pack, stages] of solutions.entries()) {
      await page.locator('#pack').selectOption(String(pack));
      await page.locator('#start').click();
      assert.equal(await page.locator('#board button[tabindex="0"]').count(), 1);
      assert.match(await page.locator(':focus').getAttribute('aria-label'), /try this tile first/);
      if (pack === 0 && process.env.SIGNAL_SCREENSHOT_DIR) {
        await page.screenshot({path: path.join(process.env.SIGNAL_SCREENSHOT_DIR, 'first-turn.png')});
      }
      const hint = page.locator('.tile.suggested');
      const hintIndex = await hint.evaluate(tile => Array.from(tile.parentElement.children).indexOf(tile));
      for (let turn = 0; turn < 3 && await hint.count(); turn++) await hint.click();
      assert.equal(await hint.count(), 0, 'authored first move completes the guided turn');
      assert.equal(hintIndex, stages[0][0]);
      await page.locator('#end').click();
      await page.locator('#start').click();
      if (pack === 0) {
        await page.keyboard.press('ArrowRight');
        assert.match(await page.locator(':focus').getAttribute('aria-label'), /column 3/);
        const initial = await page.locator(':focus').getAttribute('aria-label');
        await page.keyboard.press('Enter');
        assert.notEqual(await page.locator(':focus').getAttribute('aria-label'), initial);
        assert.equal(await page.locator('#moves').textContent(), '01');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator(':focus').getAttribute('id'), 'start');
        await page.locator('#start').click();
        await page.clock.fastForward(18_000);
      }
      for (const [stage, turns] of stages.entries()) {
        assert.match(await page.locator('#stage-title').textContent(), new RegExp('^0' + (stage + 1)));
        assert.equal(await tiles.count(), stage === 0 ? 16 : 25);
        if (stage === 2) {
          const linked = page.locator('.tile.linked');
          const startMasks = await linked.evaluateAll(list => list.map(tile => tile.dataset.mask));
          await linked.first().click();
          const rotatedMasks = await linked.evaluateAll(list => list.map(tile => tile.dataset.mask));
          assert.deepEqual(rotatedMasks, startMasks.map(mask => String(((mask << 1) & 15) | (mask >> 3))));
          for (let turn = 0; turn < 3; turn++) await linked.first().click();
          assert.deepEqual(await linked.evaluateAll(list => list.map(tile => tile.dataset.mask)), startMasks);
        }
        for (const tileIndex of turns) {
          if (!(await tiles.nth(tileIndex).isEnabled())) break;
          if (pack === 0) await keyboardTurn(page, tileIndex, stage === 0 ? 4 : 5, stage === 0 ? 'Space' : 'Enter');
          else await tiles.nth(tileIndex).click();
        }
        assert.equal(await page.locator('#signal-label').textContent(), 'On air');
        if (stage < 2) await page.clock.runFor(760);
      }
      assert.equal(await page.locator('#result').isVisible(), true);
      assert.match(await page.locator('#result-title').textContent(), /on air/);
      assert.equal(await page.locator('#scores li').count(), 1);
      assert.equal(await page.locator(':focus').getAttribute('id'), 'again');
      if (pack === 0 && process.env.SIGNAL_SCREENSHOT_DIR) {
        await page.screenshot({path: path.join(process.env.SIGNAL_SCREENSHOT_DIR, 'result.png'), animations: 'disabled'});
      }
      if (pack === 0) {
        await page.locator('#again').click();
        assert.equal(await page.locator('#session-label').textContent(), 'Timed run · pack 01');
        assert.equal(await page.locator('#moves').textContent(), '00');
        await page.locator('#end').click();
      } else {
        await page.locator('#return').click();
      }
    }

    await page.reload();
    assert.equal(await page.locator('#scores li').count(), 1);
    await page.locator('#practice').click();
    await page.clock.fastForward(61_000);
    assert.equal(await page.locator('#time').textContent(), 'Untimed');
    assert.equal(await page.locator('#session').isVisible(), true);
    await page.locator('#end').click();
    await page.locator('#start').click();
    await page.clock.fastForward(51_000);
    assert.equal(await page.locator('.rig.is-urgent').count(), 1);
    await page.clock.fastForward(10_000);
    assert.equal(await page.locator('#result-title').textContent(), 'Signal lost.');
    assert.equal(await page.locator('#scores li').count(), 1);
    assert.equal(await page.locator('#again').textContent(), 'Try again');
    await page.locator('#again').click();
    assert.equal(await page.locator('#session').isVisible(), true);
    assert.equal(await page.locator('#moves').textContent(), '00');

    if (await page.locator('#sound').isEnabled()) {
      await page.locator('#sound').click();
      await page.waitForFunction(() => document.getElementById('sound').getAttribute('aria-pressed') === 'true');
      await page.locator('#sound').click();
      assert.equal(await page.locator('#sound').getAttribute('aria-pressed'), 'false');
    }
    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, reducedMotion: 'reduce'
    });
    phone.on('pageerror', error => errors.push(error.message));
    phone.on('request', request => { if (/^https?:/.test(request.url())) remote.push(request.url()); });
    await phone.clock.install();
    await phone.goto(demo);
    if (process.env.SIGNAL_SCREENSHOT_DIR) {
      await phone.screenshot({path: path.join(process.env.SIGNAL_SCREENSHOT_DIR, 'mobile.png')});
    }
    await phone.locator('#start').tap();
    for (const turns of solutions[0].slice(0, 2)) {
      for (const index of turns) {
        const tile = phone.locator('#board button').nth(index);
        if (!(await tile.isEnabled())) break;
        await tile.tap();
      }
      await phone.clock.runFor(760);
    }
    const mobileBoard = await phone.locator('#board').boundingBox();
    assert.ok(mobileBoard.y + mobileBoard.height <= 844, 'full board fits the phone viewport');
    assert.ok(await phone.locator('.tile').first().evaluate(tile => tile.offsetWidth >= 44));
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (process.env.SIGNAL_SCREENSHOT_DIR) {
      await phone.screenshot({path: path.join(process.env.SIGNAL_SCREENSHOT_DIR, 'mobile-playing.png')});
    }
    await phone.setViewportSize({ width: 320, height: 568 });
    assert.ok(await phone.locator('.tile').first().evaluate(tile => tile.offsetWidth >= 44));
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const narrowBoard = await phone.locator('#board').boundingBox();
    assert.ok(narrowBoard.y + narrowBoard.height <= 568, 'full board fits the small phone viewport');
    if (process.env.SIGNAL_SCREENSHOT_DIR) {
      await phone.screenshot({path: path.join(process.env.SIGNAL_SCREENSHOT_DIR, 'small-playing.png')});
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(remote, []);
    console.log('PASS: 24 circuits, complete keyboard run, relay gating, coupled rotors, score persistence, practice, timeout, audio toggle, touch and responsive layout, offline loading.');
  } finally {
    await browser.close();
  }
}

verify().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
