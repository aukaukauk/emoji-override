import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { E, skipWithoutChrome, useBrowser } from './support/harness.mjs';

// However much there is to do, only so much is changed between two frames, so that neither the
// page nor the browser stops for it. That holds for switching on, for what a page adds later,
// and for switching off, which gives the page its text back a part at a time.
describe('work that is spread over frames', skipWithoutChrome, () => {
  const browser = useBrowser();

  const MARK = 'data-noto-emoji-only';
  const cells = (count) => Array.from({ length: count }, () => `<span class="cell">${E.grin}</span>`).join('');
  const lines = (count) => Array.from({ length: count }, (_, index) => `<p>line ${index} ${E.grin} text</p>`).join('');

  // Follows a count from frame to frame until the extension has no work left.
  const WATCH = `window.watch = async (count) => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const seen = [count()];
    const marker = [];
    for (let frames = 0; frames < 2000; frames += 1) {
      await frame();
      seen.push(count());
      marker.push(document.documentElement.hasAttribute('data-noto-emoji-enabled'));
      if (!window.__notoEmojiOverride.busy() && frames > 2) break;
    }
    await __t.settle();
    seen.push(count());
    const steps = [];
    for (let index = 1; index < seen.length; index += 1) steps.push(Math.abs(seen[index] - seen[index - 1]));
    return { first: seen[0], last: seen[seen.length - 1], largest: Math.max(...steps), changes: steps.filter(Boolean).length, seen, marker };
  };`;

  test('elements are marked a number at a time, and let go the same way', async () => {
    const page = await browser.open({
      init: WATCH,
      stub: { storage: { sync: { enabled: false } } },
      head: '<style>.cell { display: inline-block; width: 30px; font: 20px Arial; }</style>',
      body: `<div id="grid">${cells(3000)}</div>`
    });

    const result = await page.evaluate(async (mark) => {
      await __t.settle();
      const count = () => document.querySelectorAll(`[${mark}]`).length;

      const on = window.watch(count);
      await chrome.storage.sync.set({ enabled: true });
      const marking = await on;

      const off = window.watch(count);
      await chrome.storage.sync.set({ enabled: false });
      const leaving = await off;
      // The stylesheet stays on for as long as an element is still marked.
      const markerWhileMarked = leaving.seen.slice(1, -1).every((left, index) => left === 0 || leaving.marker[index]);

      return {
        marking: [marking.first, marking.last, marking.largest, marking.changes],
        leaving: [leaving.first, leaving.last, leaving.largest, leaving.changes],
        markerWhileMarked,
        markerAtTheEnd: __t.marker(),
        text: document.getElementById('grid').textContent.length,
        nodes: document.querySelectorAll('#grid > span').length
      };
    }, MARK);

    const [, marked, mostMarked, markingSteps] = result.marking;
    const [, left, mostLetGo, leavingSteps] = result.leaving;
    assert.equal(marked, 3000);
    assert.ok(mostMarked <= 2048 && markingSteps >= 3, `marked in ${markingSteps} steps, ${mostMarked} at most`);
    assert.equal(left, 0);
    assert.ok(mostLetGo <= 2048 && leavingSteps >= 3, `let go in ${leavingSteps} steps, ${mostLetGo} at most`);
    assert.equal(result.markerWhileMarked, true);
    assert.equal(result.markerAtTheEnd, false);
    assert.equal(result.text, 3000 * E.grin.length);
    assert.equal(result.nodes, 3000);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('texts are taken apart a hundred to a frame, and put together again the same way', async () => {
    const page = await browser.open({
      init: WATCH,
      stub: { storage: { sync: { enabled: false } } },
      body: `<div id="list">${lines(700)}</div>`
    });

    const result = await page.evaluate(async () => {
      await __t.settle();
      const count = () => document.querySelectorAll('.noto-emoji-wrapped').length;

      const on = window.watch(count);
      await chrome.storage.sync.set({ enabled: true });
      const wrapping = await on;

      const off = window.watch(count);
      await chrome.storage.sync.set({ enabled: false });
      const leaving = await off;

      return {
        wrapping: [wrapping.last, wrapping.largest, wrapping.changes],
        leaving: [leaving.last, leaving.largest, leaving.changes],
        text: document.getElementById('list').children[699].textContent,
        nodes: document.getElementById('list').children[699].childNodes.length
      };
    });

    // A frame of the test can see the work of two frames of the extension, not more.
    assert.equal(result.wrapping[0], 700);
    assert.ok(result.wrapping[1] <= 200 && result.wrapping[2] >= 4, `wrapped in ${result.wrapping[2]} steps, ${result.wrapping[1]} at most`);
    assert.equal(result.leaving[0], 0);
    assert.ok(result.leaving[1] <= 200 && result.leaving[2] >= 4, `put back in ${result.leaving[2]} steps, ${result.leaving[1]} at most`);
    assert.equal(result.text, `line 699 ${E.grin} text`);
    assert.equal(result.nodes, 1);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('switching on again while the page is being given its text back', async () => {
    const page = await browser.open({
      head: '<style>.cell { display: inline-block; width: 30px; font: 20px Arial; }</style>',
      body: `<div id="grid">${cells(2000)}</div><div id="list">${lines(400)}</div>`
    });

    const result = await page.evaluate(async (mark) => {
      await __t.settle();
      const state = () => [document.querySelectorAll(`[${mark}]`).length, document.querySelectorAll('.noto-emoji-wrapped').length, __t.marker()];
      const before = state();

      await chrome.storage.sync.set({ enabled: false });
      await new Promise((resolve) => requestAnimationFrame(() => resolve()));
      const during = state();
      await chrome.storage.sync.set({ enabled: true });
      await __t.settle();
      return { before, during, after: state(), busy: window.__notoEmojiOverride.busy() };
    }, MARK);

    assert.deepEqual(result.before, [2000, 400, true]);
    const [marked, wrapped, marker] = result.during;
    assert.ok(marked + wrapped > 0 && marked + wrapped < 2400, `${marked} marked and ${wrapped} wrapped in the middle`);
    assert.equal(marker, true);
    assert.deepEqual(result.after, [2000, 400, true]);
    assert.equal(result.busy, false);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('a document that is not being shown is done in one go', async () => {
    // No frames are drawn there, so there is nothing to hold up and no frame to wait for.
    const init = `Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'hidden' });`;
    const page = await browser.open({
      init,
      head: '<style>.cell { display: inline-block; width: 30px; font: 20px Arial; }</style>',
      body: `<div id="grid">${cells(2000)}</div><div id="list">${lines(400)}</div>`
    });

    const result = await page.evaluate(async (mark) => {
      await __t.settle();
      const state = () => [document.querySelectorAll(`[${mark}]`).length, document.querySelectorAll('.noto-emoji-wrapped').length, __t.marker()];
      const before = state();
      await chrome.storage.sync.set({ enabled: false });
      await __t.sleep(0);
      return { before, after: state(), busy: window.__notoEmojiOverride.busy() };
    }, MARK);

    assert.deepEqual(result, { before: [2000, 400, true], after: [0, 0, false], busy: false });
    assert.deepEqual(page.errors, []);
    await page.close();
  });
});
