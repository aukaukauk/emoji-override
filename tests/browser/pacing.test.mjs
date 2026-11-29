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

  // Waits for the next frame. Not for ever: a document that is not drawn, as one can be when a
  // test before this one has failed and left its page open, would keep the test from ending.
  const FRAME = `window.frame = () => new Promise((resolve) => {
    const timer = setTimeout(resolve, 1000);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve();
    });
  });`;

  // Follows a count from frame to frame until the extension has no work left.
  const WATCH = `${FRAME}
  window.watch = async (count) => {
    const frame = window.frame;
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

      // Switched on once more: the number starts low again.
      const again = window.watch(count);
      await chrome.storage.sync.set({ enabled: true });
      const marked = (await again).seen;
      await chrome.storage.sync.set({ enabled: false });
      await __t.settle();

      return {
        marking: [marking.first, marking.last, marking.largest, marking.changes],
        leaving: [leaving.first, leaving.last, leaving.largest, leaving.changes],
        firstSteps: [marking.seen, leaving.seen.map((left) => 3000 - left), marked].map((seen) => seen.find((value) => value > 0)),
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
    // Each time it starts with a few, whatever number the time before ended with. (A frame of
    // the test can see the work of two frames of the extension.)
    for (const first of result.firstSteps) assert.ok(first <= 48, `the first steps were ${result.firstSteps.join(', ')}`);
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
      init: FRAME,
      head: '<style>.cell { display: inline-block; width: 30px; font: 20px Arial; }</style>',
      body: `<div id="grid">${cells(2000)}</div><div id="list">${lines(400)}</div>`
    });

    const result = await page.evaluate(async (mark) => {
      await __t.settle();
      const state = () => [document.querySelectorAll(`[${mark}]`).length, document.querySelectorAll('.noto-emoji-wrapped').length, __t.marker()];
      const before = state();

      await chrome.storage.sync.set({ enabled: false });
      await window.frame();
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

  test('fewer elements are marked in a frame where the browser takes long over each', async () => {
    // The page stands in for a slow browser: after every frame's layout it is busy for three
    // milliseconds for each element that was marked since the frame before.
    const slow = `(() => {
      let last = 0;
      let owed = 0;
      let wide = false;
      const start = () => {
        const probe = document.body.appendChild(document.createElement('div'));
        new ResizeObserver(() => {
          const until = performance.now() + owed;
          while (performance.now() < until);
        }).observe(probe);
        const tick = () => {
          const now = document.querySelectorAll('[${MARK}]').length;
          owed = Math.abs(now - last) * 3;
          last = now;
          wide = !wide;
          probe.style.width = wide ? '2px' : '1px';
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      };
      addEventListener('DOMContentLoaded', start);
    })();`;
    const page = await browser.open({
      init: WATCH + slow,
      stub: { storage: { sync: { enabled: false } } },
      head: '<style>.cell { display: inline-block; width: 30px; font: 20px Arial; }</style>',
      body: `<div id="grid">${cells(240)}</div>`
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
      const steps = (seen) => seen.slice(1).map((value, index) => Math.abs(value - seen[index])).filter(Boolean);
      return { marked: marking.last, left: leaving.last, marking: steps(marking.seen), leaving: steps(leaving.seen) };
    }, MARK);

    assert.equal(result.marked, 240);
    assert.equal(result.left, 0);
    for (const steps of [result.marking, result.leaving]) {
      // Sixteen to begin with, eight from then on, and sixteen now and then to see whether
      // that still takes as long. A frame of the test can see two of those.
      assert.ok(Math.max(...steps) <= 32, `steps of ${steps.join(' ')}`);
      assert.ok(steps.filter((step) => step <= 16).length >= steps.length * 0.7, `steps of ${steps.join(' ')}`);
    }
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('elements that cannot be marked after all are wrapped a hundred to a frame, like other texts', async () => {
    // List items were counted as elements to be marked, and by the time the walk gets to them
    // thousands of those may be changed in one frame.
    const items = Array.from({ length: 1200 }, () => `<li>${E.grin}</li>`).join('');
    const page = await browser.open({
      init: WATCH,
      stub: { storage: { sync: { enabled: false } } },
      head: '<style>.cell { display: inline-block; width: 30px; font: 20px Arial; }</style>',
      body: `<div id="grid">${cells(2500)}</div><ul id="list">${items}</ul>`
    });

    const result = await page.evaluate(async (mark) => {
      await __t.settle();
      const on = window.watch(() => document.querySelectorAll('.noto-emoji-wrapped').length);
      await chrome.storage.sync.set({ enabled: true });
      const wrapping = await on;
      return {
        wrapped: wrapping.last,
        largest: wrapping.largest,
        marked: document.querySelectorAll(`#grid [${mark}]`).length,
        markedItems: document.querySelectorAll(`#list [${mark}]`).length,
        items: [...document.querySelectorAll('#list li')].every((item) => item.querySelectorAll('.noto-emoji-wrapped').length === 1)
      };
    }, MARK);

    assert.deepEqual([result.wrapped, result.marked, result.markedItems, result.items], [1200, 2500, 0, true]);
    assert.ok(result.largest <= 200, `${result.largest} texts were wrapped in one frame`);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('texts that a page writes all at once are wrapped a hundred to a frame as well', async () => {
    const plain = Array.from({ length: 1000 }, (_, index) => `<p>row ${index}</p>`).join('');
    const page = await browser.open({ init: WATCH, body: `<div id="list">${plain}</div>` });

    const result = await page.evaluate(async (emoji) => {
      await __t.settle();
      const rows = [...document.querySelectorAll('#list p')];
      const watched = window.watch(() => document.querySelectorAll('.noto-emoji-wrapped').length);
      for (const row of rows) row.firstChild.data = `done ${emoji}`;
      // The texts are looked at once it is seen that the page does not go on writing to them.
      await __t.sleep(600);
      for (let waited = 0; waited < 20000 && document.querySelectorAll('.noto-emoji-wrapped').length < 1000; waited += 50) await __t.sleep(50);
      const wrapping = await watched;

      // One text that is written to is still wrapped before it is drawn.
      const row = rows[0];
      row.firstChild.data = `again ${emoji}`;
      await __t.sleep(500);
      await __t.settle();
      row.firstChild.data = `and again ${emoji}`;
      await Promise.resolve();
      return { wrapped: wrapping.last, largest: wrapping.largest, atOnce: row.querySelectorAll('.noto-emoji-wrapped').length, text: row.textContent };
    }, E.check);

    assert.equal(result.wrapped, 1000);
    // A hundred at once, and a hundred in the slice that follows them in the same frame.
    assert.ok(result.largest <= 300, `${result.largest} texts were wrapped in one frame`);
    assert.deepEqual([result.atOnce, result.text], [1, `and again ${E.check}`]);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('a page that keeps taking the marker off while it is given its text back gets the rest at once', async () => {
    const page = await browser.open({
      head: '<style>.cell { display: inline-block; width: 30px; font: 20px Arial; }</style>',
      body: `<div id="grid">${cells(3000)}</div><div id="list">${lines(300)}</div>`
    });

    const result = await page.evaluate(async (mark) => {
      await __t.settle();
      const root = document.documentElement;
      const { state } = window.__notoEmojiOverride;
      const ours = () => document.querySelectorAll(`[${mark}], .noto-emoji-wrapped`).length;
      const before = ours();

      await chrome.storage.sync.set({ enabled: false });
      for (let turns = 0; turns < 100 && !state.leaving; turns += 1) await Promise.resolve();
      const during = { leaving: state.leaving, ours: ours(), marker: __t.marker() };

      // Each time the extension puts the marker back, until it has had enough of that.
      let taken = 0;
      while (taken < 40 && state.leaving) {
        root.removeAttribute('data-noto-emoji-enabled');
        taken += 1;
        await Promise.resolve();
      }
      const givenUp = { leaving: state.leaving, ours: ours(), marker: __t.marker() };

      await __t.settle();
      return { before, during, taken, givenUp, after: { ours: ours(), marker: __t.marker(), busy: window.__notoEmojiOverride.busy() }, text: document.getElementById('list').lastChild.textContent };
    }, MARK);

    assert.equal(result.before, 3300);
    assert.equal(result.during.leaving, true);
    assert.ok(result.during.ours > 0 && result.during.ours < 3300, `${result.during.ours} were still ours`);
    assert.equal(result.during.marker, true);
    assert.ok(result.taken > 20 && result.taken < 40, `the marker was taken off ${result.taken} times`);
    // Nothing is left half done, and the marker is not put back one last time.
    assert.deepEqual(result.givenUp, { leaving: false, ours: 0, marker: false });
    assert.deepEqual(result.after, { ours: 0, marker: false, busy: false });
    assert.equal(result.text, `line 299 ${E.grin} text`);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('what a page takes out of the document while it is given its text back is followed there', async () => {
    const page = await browser.open({ body: `<div id="list">${lines(600)}</div>` });

    const result = await page.evaluate(async (mark) => {
      await __t.settle();
      const { state } = window.__notoEmojiOverride;
      const list = document.getElementById('list');
      const row = list.lastChild;
      const text = row.firstChild;
      const marked = document.body.appendChild(document.createElement('span'));
      marked.textContent = row.querySelector('.noto-emoji-wrapped').textContent;
      await __t.settle();
      const markedBefore = marked.hasAttribute(mark);

      await chrome.storage.sync.set({ enabled: false });
      for (let turns = 0; turns < 100 && !state.leaving; turns += 1) await Promise.resolve();
      const during = { leaving: state.leaving, wrapped: row.querySelectorAll('.noto-emoji-wrapped').length };

      // A row that is taken out to be used again, and then emptied by taking its text node out.
      row.remove();
      await Promise.resolve();
      text.remove();
      // And a mark that the page takes off stays off.
      marked.removeAttribute(mark);
      await Promise.resolve();
      const markedDuring = marked.hasAttribute(mark);

      await __t.settle();
      return { markedBefore, during, markedDuring, row: row.innerHTML, text: text.data, left: document.querySelectorAll('.noto-emoji-wrapped').length };
    }, MARK);

    assert.equal(result.markedBefore, true);
    assert.deepEqual(result.during, { leaving: true, wrapped: 1 });
    assert.equal(result.markedDuring, false);
    // The text goes with its node, as it does while the extension is on.
    assert.deepEqual([result.row, result.text, result.left], ['', `line 599 ${E.grin} text`, 0]);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('switching off and on again in one breath leaves one run of slices, not two', async () => {
    // The test decides when a slice may run, and sees how many are waiting for that.
    const idle = `(() => {
      const waiting = [];
      window.requestIdleCallback = (callback) => { waiting.push(callback); };
      window.__idle = {
        run() {
          const callbacks = waiting.splice(0);
          for (const callback of callbacks) callback({ didTimeout: false, timeRemaining: () => 0 });
          return callbacks.length;
        }
      };
    })();`;
    const page = await browser.open({
      init: FRAME + idle,
      stub: { storage: { sync: { enabled: false } } },
      body: `<div id="list">${lines(400)}</div>`
    });

    const result = await page.evaluate(async () => {
      await __t.sleep(50);
      const { state } = window.__notoEmojiOverride;
      const wrapped = () => document.querySelectorAll('.noto-emoji-wrapped').length;
      const switchTo = async (enabled) => {
        await chrome.storage.sync.set({ enabled });
        for (let turns = 0; turns < 200 && state.active !== enabled; turns += 1) await Promise.resolve();
      };

      await switchTo(true);
      window.__idle.run();
      const first = wrapped();

      // Few enough that they are all given back at once, while the next slice is waiting.
      await __t.sleep(50);
      await switchTo(false);
      const off = { wrapped: wrapped(), leaving: state.leaving };
      await switchTo(true);

      // The slice that was waiting finds that it has been called off.
      window.__idle.run();
      const ran = [];
      for (let turns = 0; turns < 20000 && window.__notoEmojiOverride.busy(); turns += 1) {
        const slices = window.__idle.run();
        if (slices) ran.push(slices);
        // After a slice that changed enough for now, the next is only asked for in a frame.
        else await window.frame();
      }
      return { first, off, most: Math.max(...ran), slices: ran.length, wrapped: wrapped() };
    });

    assert.ok(result.first > 0 && result.first <= 100, `the first slice wrapped ${result.first}`);
    assert.deepEqual(result.off, { wrapped: 0, leaving: false });
    assert.ok(result.slices >= 10, `${result.slices} slices`);
    assert.equal(result.most, 1);
    assert.equal(result.wrapped, 400);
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
