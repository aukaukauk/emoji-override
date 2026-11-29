// Decides how many elements may be given another font between two frames.
//
// An element that changes its font has its text shaped again, and what that costs differs a
// thousandfold from one system to the next. So the number is found out as the work goes: after
// each frame the browser is asked how long it took, and the next number follows from that.
//
// One frame does not say enough. A frame that took long may have taken long because of what
// was changed in it, and then fewer changes make it shorter. Or the page takes that long over
// any frame in which something has changed, however little, and then fewer changes only make
// for more of such frames. The two are told apart by comparing two frames in which different
// numbers were changed: from those follow what a frame costs anyway, and what each element
// adds to it.
//
// This file holds that judgement and nothing else: no DOM, no timers.
(() => {
  // The number a document starts with, and the least and the most it can become.
  const START = 16;
  const MIN = 8;
  const MAX = 4096;
  // What a frame may take: enough less than a sixtieth of a second that the page's own work
  // still fits in. Where a frame takes more than half of this whatever is changed in it, it
  // may take twice what it takes anyway.
  const FRAME_MS = 12;
  // A frame is compared with the last one in which a clearly different number was changed.
  // After this many frames that one says too little about the part of the page the work has
  // reached by now, and another number is tried for one frame.
  const COMPARE_FOR = 8;

  const apart = (a, b) => Math.max(a, b) >= 1.5 * Math.min(a, b);

  function createPace() {
    let size = START;
    let last = null;
    let other = null;
    let age = 0;

    function reset() {
      size = START;
      last = null;
      other = null;
      age = 0;
    }

    // A frame in which `count` elements had changed took the browser `took` milliseconds.
    function measured(count, took) {
      if (!(count > 0) || !(took >= 0)) return;

      if (last && apart(last.count, count)) {
        other = last;
        age = 0;
      } else {
        age += 1;
        if (age > COMPARE_FOR) other = null;
      }
      last = { count, took };

      let next;
      if (took <= FRAME_MS / 2) {
        // A frame this quick stays in time with twice as many, whatever else is known.
        next = count * 2;
      } else if (!other) {
        // Nothing to compare with. Fewer are tried, which costs nothing; only where there
        // cannot be fewer are more tried.
        next = count <= MIN ? count * 2 : count / 2;
      } else {
        const [low, high] = last.count < other.count ? [last, other] : [other, last];
        const each = Math.max(0, (high.took - low.took) / (high.count - low.count));
        const anyway = each ? Math.max(0, low.took - each * low.count) : Math.min(low.took, high.took);
        const spare = Math.max(FRAME_MS - anyway, anyway);
        // Never more than twice as many as the last time: the two frames may have been
        // measured wrongly, and the next one puts that right.
        next = each ? Math.min(spare / each, count * 2) : count * 2;
      }

      size = Math.round(Math.min(MAX, Math.max(MIN, next)));
    }

    return {
      get size() {
        return size;
      },
      measured,
      reset
    };
  }

  globalThis.__notoEmojiOverride ||= {};
  globalThis.__notoEmojiOverride.pace = { createPace, START, MIN, MAX, FRAME_MS };
})();
