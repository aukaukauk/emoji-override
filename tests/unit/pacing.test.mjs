import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { loadExtensionScript } from './support/load.mjs';

const { createPace, START, MIN, MAX, FRAME_MS } = loadExtensionScript('scripts/pacing.js').pace;

// Numbers between 0 and 1 that are the same on every run.
function numbers(seed) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

// Plays frames against a browser that takes `cost(count, frame)` milliseconds over a frame in
// which `count` elements had changed. Returns how many were changed in each frame and how
// long each took. With `total`, the frames end when that many elements are done.
function play(cost, { frames = 60, total = Infinity, jitter = 0 } = {}) {
  const pace = createPace();
  const random = numbers(7);
  const counts = [];
  const times = [];
  let left = total;

  for (let frame = 0; frame < frames && left > 0; frame += 1) {
    const count = Math.min(pace.size, left);
    left -= count;
    const took = cost(count, frame) * (1 + jitter * (2 * random() - 1));
    counts.push(count);
    times.push(took);
    // As in the extension: only a frame for which the whole number was used is measured.
    if (count === pace.size) pace.measured(count, took);
  }
  return { counts, times, left };
}

const longest = (values) => Math.max(...values);

describe('how many elements change between two frames', () => {
  test('starts low and stays within its limits', () => {
    const pace = createPace();
    assert.equal(pace.size, START);
    assert.ok(MIN < START && START < MAX);

    for (const took of [0, 0.5, 1000]) {
      const one = createPace();
      for (let frame = 0; frame < 40; frame += 1) {
        one.measured(one.size, took);
        assert.ok(one.size >= MIN && one.size <= MAX && Number.isInteger(one.size), `${one.size} after a frame of ${took} ms`);
      }
    }
  });

  test('doubles for as long as the frames are quick', () => {
    const { counts, times } = play((count) => 2 + 0.005 * count, { total: 4000 });
    assert.deepEqual(counts.slice(0, 7), [16, 32, 64, 128, 256, 512, 1024]);
    assert.ok(counts.length <= 9, `${counts.length} frames`);
    assert.ok(longest(times) <= FRAME_MS, `the longest frame took ${longest(times)} ms`);
  });

  test('goes down to the least where every element costs a lot, and stays there', () => {
    // Two milliseconds for each: sixteen of them are a frame of 32 ms already.
    const { counts, times } = play((count) => 2 * count);
    assert.equal(counts[1], MIN);
    // Now and then more are tried for one frame, to see whether that still costs more.
    const after = counts.slice(1);
    assert.ok(after.filter((count) => count === MIN).length >= after.length * 0.85, counts.join(' '));
    assert.ok(longest(after) <= 2 * MIN, counts.join(' '));
    assert.equal(longest(times.slice(1)), 2 * 2 * MIN);
  });

  test('settles on the number that fills a frame, without going back and forth', () => {
    for (const [each, anyway] of [[0.35, 0], [1.3, 0], [0.7, 3], [0.1, 5]]) {
      const { counts, times } = play((count) => anyway + each * count, { frames: 80 });
      const settled = counts.slice(10);
      const wanted = Math.max(MIN, Math.round((FRAME_MS - anyway) / each));

      // Nearly every frame changes the number that fits, and the others fewer or, where there
      // cannot be fewer, twice the least.
      const fitting = settled.filter((count) => Math.abs(count - wanted) <= 1).length;
      assert.ok(fitting >= settled.length * 0.8, `${each} ms each: ${counts.join(' ')}`);
      assert.ok(longest(settled) <= Math.max(wanted + 1, 2 * MIN), `${each} ms each: ${counts.join(' ')}`);
      assert.ok(longest(times.slice(10)) <= Math.max(FRAME_MS * 1.05, anyway + each * 2 * MIN), `${each} ms each: a frame of ${longest(times.slice(10))} ms`);
    }
  });

  test('goes up where every frame takes long whatever is changed in it', () => {
    // Smaller steps would not make such frames shorter, only more of them.
    for (const jitter of [0, 0.1]) {
      const { counts, left } = play(() => 100, { total: 4000, jitter });
      assert.equal(left, 0);
      assert.ok(counts.length <= 12, `${counts.length} frames: ${counts.join(' ')}`);
    }
  });

  test('lets a frame take twice what it takes anyway, and no more', () => {
    const { counts, times } = play((count) => 20 + 0.1 * count, { frames: 60 });
    const settled = times.slice(12);
    assert.ok(longest(settled) <= 41, `the longest frame took ${longest(settled)} ms: ${counts.join(' ')}`);
    assert.ok(settled.filter((took) => took >= 39).length >= settled.length * 0.8, counts.join(' '));
  });

  test('gives way at once when the elements get dearer, and picks up again when they get cheaper', () => {
    const dearer = play((count, frame) => (frame < 12 ? 0.05 : 1) * count, { frames: 40 });
    // One frame finds it out. The next one is quick again.
    assert.ok(dearer.times[12] > 100);
    assert.ok(longest(dearer.times.slice(13)) <= FRAME_MS * 1.05, dearer.counts.join(' '));

    const cheaper = play((count, frame) => (frame < 12 ? 1 : 0.05) * count, { frames: 40 });
    assert.ok(longest(cheaper.counts.slice(0, 12)) <= 16, cheaper.counts.join(' '));
    assert.ok(cheaper.counts[20] >= 200, cheaper.counts.join(' '));
  });

  test('gets over one frame that took long for another reason', () => {
    const { counts } = play((count, frame) => (frame === 10 ? 300 : 0.1 * count), { frames: 30 });
    assert.equal(counts[10], 120);
    assert.equal(counts[11], MIN);
    assert.equal(counts[15], 120, counts.join(' '));
  });

  test('keeps the frames short when the measurements are rough', () => {
    for (const [each, anyway] of [[0.35, 0], [0.35, 2], [1.3, 0]]) {
      const { counts, times } = play((count) => anyway + each * count, { frames: 200, jitter: 0.3 });
      const sorted = [...times].sort((a, b) => a - b);
      // Nine frames in ten within one and a half times the aim, and none far beyond it.
      assert.ok(sorted[Math.floor(sorted.length * 0.9)] <= FRAME_MS * 1.5, `${each} ms each: ${sorted[Math.floor(sorted.length * 0.9)]} ms`);
      assert.ok(longest(times) <= FRAME_MS * 3, `${each} ms each: a frame of ${longest(times)} ms`);
      // And the work gets done: on average at least half of what fits is changed.
      const mean = counts.reduce((sum, count) => sum + count, 0) / counts.length;
      assert.ok(mean >= Math.max(MIN, (FRAME_MS - anyway) / each / 2), `${each} ms each: ${mean} on average`);
    }
  });

  test('starts anew after a reset, and takes no notice of a frame that says nothing', () => {
    const pace = createPace();
    for (let frame = 0; frame < 6; frame += 1) pace.measured(pace.size, 1);
    assert.ok(pace.size > START);

    const before = pace.size;
    pace.measured(0, 5);
    pace.measured(NaN, 5);
    pace.measured(10, NaN);
    assert.equal(pace.size, before);

    pace.reset();
    assert.equal(pace.size, START);
    // What was measured before the reset is not compared with.
    pace.measured(START, FRAME_MS);
    assert.equal(pace.size, START / 2);
  });
});
