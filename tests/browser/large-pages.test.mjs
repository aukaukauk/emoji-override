import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { E, skipWithoutChrome, useBrowser } from './support/harness.mjs';

// The work is cut into slices so that a large page stays responsive. Here the test decides
// when a slice may run, and each one is told that its time is up as soon as it asks, which it
// does after every text it has wrapped.
describe('large pages', skipWithoutChrome, () => {
  const browser = useBrowser();

  const init = `(() => {
    const waiting = [];
    window.requestIdleCallback = (callback) => { waiting.push(callback); };
    window.__slices = {
      run(limit = 1) {
        let done = 0;
        while (waiting.length && done < limit) {
          waiting.shift()({ didTimeout: false, timeRemaining: () => 0 });
          done += 1;
        }
        return done;
      },
      // Runs the next slice. After a slice that changed as much as one frame may take, the
      // next one is only asked for once a frame has begun, so that is waited for. Says
      // whether a slice ran.
      async next() {
        if (this.run()) return true;
        for (let frames = 0; frames < 30 && window.__notoEmojiOverride.busy(); frames += 1) {
          await new Promise((resolve) => requestAnimationFrame(() => resolve()));
          if (this.run()) return true;
        }
        return false;
      }
    };
  })();`;

  const paragraphs = (count) => Array.from({ length: count }, (_, index) => `<p>item ${index} ${E.grin}</p>`).join('');

  test('are worked through a slice at a time, without leaving anything out', async () => {
    const page = await browser.open({ init, body: `<main id="main">${paragraphs(500)}</main>` });

    const result = await page.evaluate(async () => {
      const main = document.getElementById('main');
      const counts = [];
      let slices = 0;
      while (await window.__slices.next() && slices < 5000) {
        slices += 1;
        if (slices <= 3) counts.push(__t.count(main));
        // Lets the extension's observer run, as it would between idle periods.
        await __t.sleep(0);
      }
      const all = [...main.children].every((paragraph) => paragraph.querySelectorAll('.noto-emoji-wrapped').length === 1);
      return { slices, counts, wrapped: __t.count(main), all };
    });

    assert.equal(result.wrapped, 500);
    assert.equal(result.all, true);
    assert.ok(result.slices >= 10, `${result.slices} slices`);
    assert.ok(result.counts[0] > 0 && result.counts[0] < 100, `the first slice wrapped ${result.counts[0]}`);
    assert.ok(result.counts[1] > result.counts[0] && result.counts[2] > result.counts[1], result.counts.join(', '));
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('carry on when the page removes the part a slice stopped in', async () => {
    const page = await browser.open({ init, body: `<main id="main">${paragraphs(300)}</main>` });

    const result = await page.evaluate(async () => {
      const main = document.getElementById('main');
      window.__slices.run();
      await __t.sleep(0);
      const afterFirst = __t.count(main);

      // Everything up to well past the place where the walk stopped.
      const removed = [...main.children].slice(0, 100);
      for (const paragraph of removed) paragraph.remove();

      let slices = 1;
      while (await window.__slices.next() && slices < 5000) {
        slices += 1;
        await __t.sleep(0);
      }
      const all = [...main.children].every((paragraph) => paragraph.querySelectorAll('.noto-emoji-wrapped').length === 1);
      return { afterFirst, left: main.children.length, wrapped: __t.count(main), all };
    });

    assert.ok(result.afterFirst > 0 && result.afterFirst < 100, `the first slice wrapped ${result.afterFirst}`);
    assert.deepEqual([result.left, result.wrapped, result.all], [200, 200, true]);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('are worked through in slices when they are a form that shadows DOM members', async () => {
    const page = await browser.open({ init, body: '<div id="host"></div>' });

    const result = await page.evaluate(async (html) => {
      // Added as a whole, the form is where the walk starts, and what the walk asks of it between
      // two slices must not be answered by one of its controls.
      const form = document.createElement('form');
      form.innerHTML = `${html}<input name="contains"><input name="isConnected"><input name="nodeType">`;
      document.getElementById('host').appendChild(form);
      await __t.sleep(0);

      let slices = 0;
      while (await window.__slices.next() && slices < 5000) {
        slices += 1;
        await __t.sleep(0);
      }
      return { slices, wrapped: Element.prototype.querySelectorAll.call(form, '.noto-emoji-wrapped').length };
    }, paragraphs(300));

    assert.equal(result.wrapped, 300);
    assert.ok(result.slices >= 4, `${result.slices} slices`);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  test('finish a shadow tree whose host was out of the document in the middle of it', async () => {
    const page = await browser.open({ init, body: '<div id="host"></div>' });

    const result = await page.evaluate(async (html) => {
      const host = document.getElementById('host');
      const widget = document.createElement('x-list');
      const root = widget.attachShadow({ mode: 'open' });
      root.innerHTML = html;
      host.appendChild(widget);
      await __t.sleep(0);

      const run = async (until = () => false) => {
        let slices = 0;
        while (!until() && await window.__slices.next() && slices < 5000) {
          slices += 1;
          await __t.sleep(0);
        }
      };

      await run(() => __t.count(root) > 0);
      const started = __t.count(root);

      // Nothing is wrapped outside the document, and the walk is given up.
      widget.remove();
      await __t.sleep(0);
      await run();
      const whileOut = __t.count(root);

      host.appendChild(widget);
      await __t.sleep(0);
      await run();
      return { started, whileOut, wrapped: __t.count(root) };
    }, paragraphs(300));

    assert.ok(result.started > 0 && result.started < 300, `the first slices wrapped ${result.started}`);
    assert.equal(result.whileOut, result.started);
    assert.equal(result.wrapped, 300);
    assert.deepEqual(page.errors, []);
    await page.close();
  });
});
